import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Store } from '../server/db/store.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dbvision-store-'));
const open = dir => new Store({ dataDir: dir, registerExitHooks: false });

function seed(store) {
  store.createUser({ id: 'USR-1', email: 'Ann@Example.com', name: 'Ann', isGuest: false, createdAt: '2026-01-01T00:00:00Z' }, 'hash-1');
  store.createProject({ id: 'PRJ-1', userId: 'USR-1', name: 'Shop', databaseType: 'sqlite', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' });
  store.createProject({ id: 'PRJ-2', userId: 'USR-1', name: 'HR', databaseType: 'sqlite', createdAt: '2026-01-03T00:00:00Z', updatedAt: '2026-01-03T00:00:00Z' });
  store.createReview({
    id: 'REV-1', projectId: 'PRJ-1', createdAt: '2026-01-04T00:00:00Z',
    healthScore: { overall: 72 },
    schemaSnapshot: { tables: [{ name: 'users', columns: [{ name: 'id' }], indexes: [], foreignKeys: [], primaryKey: ['id'] }] },
    findings: [
      { id: 'PRJ-1-F1', title: 'No PK', severity: 'CRITICAL', category: 'structure', status: 'OPEN' },
      { id: 'PRJ-1-F2', title: 'Phone', severity: 'LOW', category: 'security', status: 'OPEN' }
    ]
  });
  store.saveRecommendations('PRJ-1', [{ id: 'REC-1', projectId: 'PRJ-1', findingId: 'PRJ-1-F1', status: 'PENDING' }]);
  store.addAuditLog({ id: 'LOG-1', projectId: 'PRJ-1', timestamp: '2026-01-05T00:00:00Z', action: 'REVIEW' });
  store.addAuditLog({ id: 'LOG-2', projectId: null, timestamp: '2026-01-06T00:00:00Z', action: 'LOGIN' });
  store.addChatMessage('PRJ-1', { id: 'M1', role: 'user', content: 'hi' }, 'shop');
  store.addChatMessage('PRJ-1', { id: 'M2', role: 'assistant', content: 'hello' }, 'shop');
  store.updateSettings({ maxProfileRows: 1234 });
}

test('data survives a restart and uses real SQLite tables', () => {
  const dir = tmpDir();
  const a = open(dir);
  seed(a);
  a.close();

  assert.ok(fs.existsSync(path.join(dir, 'dbvision.sqlite')), 'sqlite file created');
  assert.ok(!fs.existsSync(path.join(dir, 'db.json')), 'no JSON file is written any more');

  const b = open(dir);
  assert.strictEqual(b.getUserByEmail('ann@example.com').id, 'USR-1', 'case-insensitive email lookup');
  assert.strictEqual(b.getUserPasswordHash('USR-1'), 'hash-1');
  assert.deepStrictEqual(b.getProjects('USR-1').map(p => p.id), ['PRJ-2', 'PRJ-1'], 'newest project first');
  assert.strictEqual(b.getReviews('PRJ-1')[0].findings.length, 2);
  assert.strictEqual(b.getFindings('PRJ-1')[1].id, 'PRJ-1-F2', 'finding order preserved');
  assert.strictEqual(b.getRecommendations('PRJ-1')[0].id, 'REC-1');
  assert.strictEqual(b.getAuditLogs('PRJ-1').length, 1);
  assert.strictEqual(b.data.auditLogs[0].id, 'LOG-2', 'audit logs newest first, project-less entries kept');
  assert.deepStrictEqual(b.getChatMessages('PRJ-1', 'shop').map(m => m.id), ['M1', 'M2']);
  assert.strictEqual(b.getSettings().maxProfileRows, 1234);
  assert.strictEqual(b.getSnapshots('PRJ-1').length, 1, 'initial snapshot stored in its own table');
  b.close();
});

test('in-place edits followed by store.save() are persisted (existing route pattern)', () => {
  const dir = tmpDir();
  const a = open(dir);
  seed(a);
  a.flush();

  const latest = a.getReviews('PRJ-1')[0];
  latest.schemaSnapshot = { tables: [], profiled: true };   // mutate returned object
  latest.findings[0].status = 'APPLIED';
  a.save();
  a.updateFinding('PRJ-1-F2', { status: 'ACKNOWLEDGED' });
  a.close();

  const b = open(dir);
  const review = b.getReviews('PRJ-1')[0];
  assert.strictEqual(review.schemaSnapshot.profiled, true);
  assert.deepStrictEqual(review.findings.map(f => f.status), ['APPLIED', 'ACKNOWLEDGED']);
  b.close();
});

test('deleting a project cascades and leaves other projects intact', () => {
  const dir = tmpDir();
  const a = open(dir);
  seed(a);
  assert.strictEqual(a.deleteProject('PRJ-1', 'USR-1'), true);
  a.close();

  const b = open(dir);
  assert.deepStrictEqual(b.getProjects('USR-1').map(p => p.id), ['PRJ-2']);
  assert.strictEqual(b.getReviews('PRJ-1').length, 0);
  assert.strictEqual(b.getRecommendations('PRJ-1').length, 0);
  assert.strictEqual(b.getChatMessages('PRJ-1', 'shop').length, 0);
  assert.strictEqual(b.getAuditLogs('PRJ-1').length, 0);
  b.close();
});

test('only changed rows are written, and the database enforces foreign keys', () => {
  const dir = tmpDir();
  const a = open(dir);
  seed(a);
  a.flush();

  assert.deepStrictEqual(a.storage.save(a.data), { upserted: 0, deleted: 0 }, 'no change -> no writes');
  a.updateProject('PRJ-2', { name: 'HR v2' });
  const stats = a.storage.save(a.data);
  assert.strictEqual(stats.upserted, 1, 'exactly one row rewritten');

  assert.throws(
    () => a.storage.db.prepare("INSERT INTO reviews (id, project_id, data) VALUES ('X', 'NO-SUCH-PROJECT', '{}')").run(),
    /FOREIGN KEY/i
  );
  a.close();
});

test('an existing db.json is imported once and kept as a backup', () => {
  const dir = tmpDir();
  const legacy = {
    users: [{ id: 'USR-9', email: 'old@user.com', name: 'Old', createdAt: 'x' }],
    userPasswords: { 'USR-9': 'h9' },
    projects: [{ id: 'PRJ-9', userId: 'USR-9', name: 'Legacy', createdAt: 'x', updatedAt: 'x', snapshots: [{ id: 'S1', label: 'Initial scan' }] }],
    reviews: [{ id: 'REV-9', projectId: 'PRJ-9', createdAt: 'x', healthScore: { overall: 55 }, findings: [{ id: 'PRJ-9-A', severity: 'HIGH', status: 'OPEN' }] }],
    findings: [], recommendations: [], auditLogs: [{ id: 'L9', projectId: 'PRJ-9', timestamp: 't' }],
    chatMessages: { 'PRJ-9': [{ id: 'm', content: 'legacy chat' }] },
    settings: { maxProfileRows: 777 }
  };
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(legacy));

  const a = open(dir);
  assert.strictEqual(a.getUserByEmail('old@user.com').id, 'USR-9');
  assert.strictEqual(a.getProjectById('PRJ-9').snapshots[0].id, 'S1');
  assert.strictEqual(a.getFindings('PRJ-9')[0].severity, 'HIGH');
  assert.strictEqual(a.getChatMessages('PRJ-9')[0].content, 'legacy chat');
  assert.strictEqual(a.getSettings().maxProfileRows, 777);
  a.close();

  assert.ok(!fs.existsSync(path.join(dir, 'db.json')));
  assert.ok(fs.existsSync(path.join(dir, 'db.json.migrated')), 'original kept as backup');

  const b = open(dir);   // second start must NOT import again or duplicate anything
  assert.strictEqual(b.data.users.length, 1);
  assert.strictEqual(b.getReviews('PRJ-9').length, 1);
  b.close();
});
