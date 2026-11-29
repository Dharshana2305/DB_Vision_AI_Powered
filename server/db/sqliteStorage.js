/**
 * SQLite persistence layer for DB Vision's OWN data (users, workspaces, reviews, findings, ...).
 *
 * Replaces the old single `data/db.json` file with a real relational database:
 *   - normalized tables with PRIMARY KEY / FOREIGN KEY ... ON DELETE CASCADE constraints
 *   - indexes on the columns that are looked up by
 *   - every save is one ACID transaction, and only rows that actually changed are written
 *     (the old code rewrote the whole multi-megabyte JSON file on every change)
 *   - WAL journal mode, so a crash can no longer leave a half-written file
 *
 * Driver: `better-sqlite3` when installed (fast, works on Node 18+), otherwise the SQLite that is
 * built into Node 22.5+ (`node:sqlite`). Both expose the same prepare/run/get/all calls.
 *
 * Design note: the long, variable-shaped part of each record (e.g. a review's schema snapshot) lives
 * in a JSON `data` column, while every field that is queried, indexed or constrained is a real column.
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

export const SCHEMA_VERSION = 1;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT,
  is_guest      INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT,
  created_at    TEXT,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              TEXT,
  database_type     TEXT,
  connection_status TEXT,
  created_at        TEXT,
  updated_at        TEXT,
  data              TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);

CREATE TABLE IF NOT EXISTS reviews (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at   TEXT,
  health_score REAL,
  data         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reviews_project ON reviews(project_id, created_at);

CREATE TABLE IF NOT EXISTS findings (
  review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  ord       INTEGER NOT NULL,
  id        TEXT NOT NULL,
  severity  TEXT,
  category  TEXT,
  status    TEXT,
  title     TEXT,
  data      TEXT NOT NULL,
  PRIMARY KEY (review_id, ord)
);
CREATE INDEX IF NOT EXISTS idx_findings_id       ON findings(id);
CREATE INDEX IF NOT EXISTS idx_findings_severity ON findings(review_id, severity);

CREATE TABLE IF NOT EXISTS recommendations (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ord        INTEGER NOT NULL,
  id         TEXT NOT NULL,
  finding_id TEXT,
  status     TEXT,
  data       TEXT NOT NULL,
  PRIMARY KEY (project_id, ord)
);
CREATE INDEX IF NOT EXISTS idx_recs_id ON recommendations(id);

CREATE TABLE IF NOT EXISTS project_snapshots (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ord        INTEGER NOT NULL,
  id         TEXT,
  label      TEXT,
  kind       TEXT,
  captured_at TEXT,
  open_count INTEGER,
  data       TEXT NOT NULL,
  PRIMARY KEY (project_id, ord)
);

-- Append-only history. Deliberately has no FOREIGN KEY: log entries (e.g. logins) are not always
-- tied to a workspace, and the trail should be able to outlive the thing it describes.
CREATE TABLE IF NOT EXISTS audit_logs (
  id           TEXT PRIMARY KEY,
  project_id   TEXT,
  database_key TEXT,
  timestamp    TEXT,
  data         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_logs(project_id, database_key);

CREATE TABLE IF NOT EXISTS chat_messages (
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  database_key TEXT NOT NULL DEFAULT '',
  ord          INTEGER NOT NULL,
  data         TEXT NOT NULL,
  PRIMARY KEY (project_id, database_key, ord)
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Table definitions used by the incremental writer. Order = parents first. */
const SPECS = [
  { table: 'users', pk: ['id'], cols: ['id', 'email', 'name', 'is_guest', 'password_hash', 'created_at', 'data'] },
  { table: 'projects', pk: ['id'], cols: ['id', 'user_id', 'name', 'database_type', 'connection_status', 'created_at', 'updated_at', 'data'] },
  { table: 'reviews', pk: ['id'], cols: ['id', 'project_id', 'created_at', 'health_score', 'data'] },
  { table: 'findings', pk: ['review_id', 'ord'], cols: ['review_id', 'ord', 'id', 'severity', 'category', 'status', 'title', 'data'] },
  { table: 'recommendations', pk: ['project_id', 'ord'], cols: ['project_id', 'ord', 'id', 'finding_id', 'status', 'data'] },
  { table: 'project_snapshots', pk: ['project_id', 'ord'], cols: ['project_id', 'ord', 'id', 'label', 'kind', 'captured_at', 'open_count', 'data'] },
  { table: 'audit_logs', pk: ['id'], cols: ['id', 'project_id', 'database_key', 'timestamp', 'data'] },
  { table: 'chat_messages', pk: ['project_id', 'database_key', 'ord'], cols: ['project_id', 'database_key', 'ord', 'data'] },
  { table: 'settings', pk: ['key'], cols: ['key', 'value'] }
];

function openDriver(file) {
  let db;
  let kind;
  try {
    const Database = require('better-sqlite3');
    db = new Database(file);
    kind = 'better-sqlite3';
  } catch {
    try {
      const { DatabaseSync } = require('node:sqlite');
      db = new DatabaseSync(file);
      kind = 'node:sqlite';
    } catch {
      throw new Error(
        'No SQLite driver available. Run "npm install better-sqlite3" (any Node version) or use Node 22.5+.'
      );
    }
  }
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
  return { db, kind };
}

/** SQLite cannot bind undefined / booleans / objects: normalise every value. */
function bindable(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

const json = v => JSON.stringify(v ?? null);

/** Turns the in-memory object graph into table rows (and skips rows whose parent is missing). */
function collectRows(data, warn) {
  const rows = Object.fromEntries(SPECS.map(s => [s.table, []]));
  const skipped = {};
  const skip = (table, id) => {
    skipped[table] = (skipped[table] || 0) + 1;
    if (skipped[table] === 1) warn(`Skipping ${table} row "${id}" because its parent record is missing.`);
  };

  const userIds = new Set();
  for (const u of data.users || []) {
    if (!u?.id) continue;
    userIds.add(u.id);
    rows.users.push({
      id: u.id,
      email: u.email || `${u.id}@unknown.local`,
      name: u.name ?? null,
      is_guest: u.isGuest ? 1 : 0,
      password_hash: data.userPasswords?.[u.id] ?? null,
      created_at: u.createdAt ?? null,
      data: json(u)
    });
  }

  // Arrays are "newest first" in memory; insert oldest first so rowid order can restore them.
  const projectIds = new Set();
  for (const p of [...(data.projects || [])].reverse()) {
    if (!p?.id) continue;
    if (!userIds.has(p.userId)) { skip('projects', p.id); continue; }
    projectIds.add(p.id);
    const { snapshots, ...rest } = p;
    rows.projects.push({
      id: p.id,
      user_id: p.userId,
      name: p.name ?? null,
      database_type: p.databaseType ?? null,
      connection_status: p.connectionStatus ?? null,
      created_at: p.createdAt ?? null,
      updated_at: p.updatedAt ?? null,
      data: json(rest)
    });
    (snapshots || []).forEach((s, ord) => {
      rows.project_snapshots.push({
        project_id: p.id,
        ord,
        id: s.id ?? null,
        label: s.label ?? null,
        kind: s.kind ?? null,
        captured_at: s.capturedAt ?? null,
        open_count: s.openCount ?? null,
        data: json(s)
      });
    });
  }

  const reviewIds = new Set();
  for (const r of [...(data.reviews || [])].reverse()) {
    if (!r?.id) continue;
    if (!projectIds.has(r.projectId)) { skip('reviews', r.id); continue; }
    reviewIds.add(r.id);
    const { findings, ...rest } = r;
    rows.reviews.push({
      id: r.id,
      project_id: r.projectId,
      created_at: r.createdAt ?? null,
      health_score: r.healthScore?.overall ?? null,
      data: json(rest)
    });
    (findings || []).forEach((f, ord) => {
      rows.findings.push({
        review_id: r.id,
        ord,
        id: String(f.id ?? `finding-${ord}`),
        severity: f.severity ?? null,
        category: f.category ?? null,
        status: f.status ?? null,
        title: f.title ?? null,
        data: json(f)
      });
    });
  }

  const recOrd = new Map();
  for (const rec of data.recommendations || []) {
    if (!rec) continue;
    if (!projectIds.has(rec.projectId)) { skip('recommendations', rec.id); continue; }
    const ord = recOrd.get(rec.projectId) || 0;
    recOrd.set(rec.projectId, ord + 1);
    rows.recommendations.push({
      project_id: rec.projectId,
      ord,
      id: String(rec.id ?? `rec-${ord}`),
      finding_id: rec.findingId ?? null,
      status: rec.status ?? null,
      data: json(rec)
    });
  }

  for (const a of [...(data.auditLogs || [])].reverse()) {
    if (!a?.id) continue;
    rows.audit_logs.push({
      id: a.id,
      project_id: a.projectId ?? null,
      database_key: a.databaseKey ?? null,
      timestamp: a.timestamp ?? null,
      data: json(a)
    });
  }

  for (const [key, messages] of Object.entries(data.chatMessages || {})) {
    const [projectId, ...rest] = key.split('::');
    const databaseKey = rest.join('::');
    if (!projectIds.has(projectId)) { skip('chat_messages', key); continue; }
    (messages || []).forEach((m, ord) => {
      rows.chat_messages.push({ project_id: projectId, database_key: databaseKey, ord, data: json(m) });
    });
  }

  for (const [key, value] of Object.entries(data.settings || {})) {
    rows.settings.push({ key, value: json(value) });
  }

  return rows;
}

export class SqliteStorage {
  constructor(dbFile, { warn = console.warn } = {}) {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    this.file = dbFile;
    this.warn = warn;
    const { db, kind } = openDriver(dbFile);
    this.db = db;
    this.driver = kind;
    this.stmts = new Map();
    /** table -> Map(rowKey -> { fp, pk }) : what is currently stored, to write only the differences */
    this.persisted = new Map(SPECS.map(s => [s.table, new Map()]));
    this.db.exec(SCHEMA_SQL);
    this.setMeta('schema_version', String(SCHEMA_VERSION));
  }

  prepare(sql) {
    let s = this.stmts.get(sql);
    if (!s) { s = this.db.prepare(sql); this.stmts.set(sql, s); }
    return s;
  }

  getMeta(key) {
    return this.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value;
  }

  setMeta(key, value) {
    this.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  isEmpty() {
    return this.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0
      && this.prepare('SELECT COUNT(*) AS n FROM projects').get().n === 0;
  }

  /** Reads the whole database back into the object graph the Store works with. */
  load() {
    const all = sql => this.prepare(sql).all();
    const parse = row => JSON.parse(row.data);

    const data = {
      users: [], userPasswords: {}, projects: [], reviews: [], findings: [],
      recommendations: [], auditLogs: [], chatMessages: {}, settings: {}
    };

    for (const r of all('SELECT id, password_hash, data FROM users ORDER BY rowid')) {
      data.users.push(parse(r));
      if (r.password_hash != null) data.userPasswords[r.id] = r.password_hash;
    }

    const snapshots = new Map();
    for (const r of all('SELECT project_id, data FROM project_snapshots ORDER BY project_id, ord')) {
      if (!snapshots.has(r.project_id)) snapshots.set(r.project_id, []);
      snapshots.get(r.project_id).push(parse(r));
    }
    for (const r of all('SELECT id, data FROM projects ORDER BY rowid DESC')) {
      const project = parse(r);
      if (snapshots.has(r.id)) project.snapshots = snapshots.get(r.id);
      data.projects.push(project);
    }

    const findings = new Map();
    for (const r of all('SELECT review_id, data FROM findings ORDER BY review_id, ord')) {
      if (!findings.has(r.review_id)) findings.set(r.review_id, []);
      findings.get(r.review_id).push(parse(r));
    }
    for (const r of all('SELECT id, data FROM reviews ORDER BY rowid DESC')) {
      const review = parse(r);
      review.findings = findings.get(r.id) || [];
      data.reviews.push(review);
    }

    for (const r of all('SELECT data FROM recommendations ORDER BY project_id, ord')) {
      data.recommendations.push(parse(r));
    }
    for (const r of all('SELECT data FROM audit_logs ORDER BY rowid DESC')) {
      data.auditLogs.push(parse(r));
    }
    for (const r of all("SELECT project_id, database_key, data FROM chat_messages ORDER BY project_id, database_key, ord")) {
      const key = r.database_key ? `${r.project_id}::${r.database_key}` : r.project_id;
      (data.chatMessages[key] ||= []).push(parse(r));
    }
    for (const r of all('SELECT key, value FROM settings')) {
      data.settings[r.key] = JSON.parse(r.value);
    }

    this.prime(data);
    return data;
  }

  /** Remember what is on disk so the next save() only writes real differences. */
  prime(data) {
    const rows = collectRows(data, () => {});
    for (const spec of SPECS) this.persisted.set(spec.table, this.fingerprints(spec, rows[spec.table]));
  }

  fingerprints(spec, rows) {
    const map = new Map();
    for (const row of rows) {
      const pk = spec.pk.map(c => row[c]);
      map.set(pk.join('\u0001'), { pk, fp: JSON.stringify(spec.cols.map(c => row[c])) });
    }
    return map;
  }

  /**
   * Writes the difference between memory and disk inside ONE transaction:
   * changed/new rows are upserted (parents first), vanished rows are deleted (children first).
   * Returns { upserted, deleted }.
   */
  save(data) {
    const rows = collectRows(data, this.warn);
    const next = new Map();
    const stats = { upserted: 0, deleted: 0 };

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const spec of SPECS) {
        const prev = this.persisted.get(spec.table);
        const now = this.fingerprints(spec, rows[spec.table]);
        next.set(spec.table, now);

        const nonPk = spec.cols.filter(c => !spec.pk.includes(c));
        const sql = `INSERT INTO ${spec.table} (${spec.cols.join(', ')}) VALUES (${spec.cols.map(() => '?').join(', ')}) `
          + (nonPk.length
            ? `ON CONFLICT(${spec.pk.join(', ')}) DO UPDATE SET ${nonPk.map(c => `${c} = excluded.${c}`).join(', ')}`
            : `ON CONFLICT(${spec.pk.join(', ')}) DO NOTHING`);
        const upsert = this.prepare(sql);

        // index rows by key for a quick lookup of the values to bind
        const byKey = new Map(rows[spec.table].map(r => [spec.pk.map(c => r[c]).join('\u0001'), r]));
        for (const [key, entry] of now) {
          if (prev.get(key)?.fp === entry.fp) continue;
          try {
            upsert.run(...spec.cols.map(c => bindable(byKey.get(key)[c])));
            stats.upserted++;
          } catch (err) {
            this.warn(`Could not save ${spec.table} row (${entry.pk.join(', ')}): ${err.message}`);
          }
        }
      }

      for (const spec of [...SPECS].reverse()) {
        const prev = this.persisted.get(spec.table);
        const now = next.get(spec.table);
        const del = this.prepare(`DELETE FROM ${spec.table} WHERE ${spec.pk.map(c => `${c} = ?`).join(' AND ')}`);
        for (const [key, entry] of prev) {
          if (!now.has(key)) {
            del.run(...entry.pk.map(bindable));
            stats.deleted++;
          }
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }

    this.persisted = next;
    return stats;
  }

  close() {
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
    try { this.db.close(); } catch { /* ignore */ }
  }
}
