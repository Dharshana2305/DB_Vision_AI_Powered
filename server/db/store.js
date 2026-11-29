import fs from 'fs';
import path from 'path';
import { HealthScorer } from '../engine/HealthScorer.js';
import { SqliteStorage } from './sqliteStorage.js';

const defaultSettings = {
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
  ollamaModel: process.env.OLLAMA_MODEL || 'llama3.2:3b',
  maskPIIBeforeAI: true,
  strictFalsePositiveFiltering: true,
  maxProfileRows: Number(process.env.MAX_PROFILE_ROWS) || 500,
  theme: 'light'
};

/**
 * Application datastore. Public API is unchanged, but persistence is now a real SQLite database
 * (see sqliteStorage.js) instead of one JSON file:
 *   - records live in normalized tables with primary/foreign keys and cascading deletes
 *   - saving is a single transaction that writes only the rows that changed
 * The hot working set is kept in memory (like an ORM identity map) so existing code that edits a
 * returned object and then calls store.save() keeps working.
 */
export class Store {
  constructor({ dataDir, registerExitHooks = true } = {}) {
    this.dataDir = dataDir || process.env.DB_VISION_DATA_DIR || path.join(process.cwd(), 'data');
    this.dbFile = path.join(this.dataDir, 'dbvision.sqlite');
    this.legacyJsonFile = path.join(this.dataDir, 'db.json');
    this.data = {
      users: [],
      userPasswords: {},
      projects: [],
      reviews: [],
      findings: [],
      recommendations: [],
      auditLogs: [],
      chatMessages: {},
      settings: { ...defaultSettings }
    };
    this.isLoaded = false;
    this.dirty = false;
    this.saveTimer = null;
    this.storage = null;
    this.init();
    if (registerExitHooks) {
      const flushNow = () => this.close();
      process.on('exit', flushNow);
      process.on('SIGINT', () => { flushNow(); process.exit(0); });
      process.on('SIGTERM', () => { flushNow(); process.exit(0); });
    }
  }

  init() {
    this.storage = new SqliteStorage(this.dbFile);
    const loaded = this.storage.load();
    this.data = { ...this.data, ...loaded };

    // One-time upgrade: import the old db.json (or its backup) into SQLite, then keep it as a backup.
    if (this.storage.isEmpty() && !this.storage.getMeta('imported_from_json')) {
      this.importLegacyJson();
    }

    // Drop legacy / unknown setting keys (e.g. removed cloud providers)
    const known = Object.keys(defaultSettings);
    this.data.settings = Object.fromEntries(
      Object.entries({ ...defaultSettings, ...this.data.settings }).filter(([k]) => known.includes(k))
    );
    this.data.settings.theme = 'light';
    // Values present in .env take precedence so manual edits of the file are honoured
    if (process.env.OLLAMA_MODEL) this.data.settings.ollamaModel = process.env.OLLAMA_MODEL;
    if (process.env.OLLAMA_BASE_URL) this.data.settings.ollamaBaseUrl = process.env.OLLAMA_BASE_URL.replace(/\/+$/, '');
    this.isLoaded = true;
    this.save();
  }

  importLegacyJson() {
    const candidates = [this.legacyJsonFile, `${this.legacyJsonFile}.bak`];
    for (const file of candidates) {
      if (!fs.existsSync(file)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
        this.data = {
          ...this.data,
          ...parsed,
          settings: { ...defaultSettings, ...(parsed.settings || {}) },
          findings: []
        };
        this.dirty = true;
        this.flush();
        this.storage.setMeta('imported_from_json', new Date().toISOString());
        // keep the original so nothing is ever lost
        try { fs.renameSync(file, `${file}.migrated`); } catch { /* non-fatal */ }
        console.log(`Imported ${path.basename(file)} into SQLite (${this.dbFile}).`);
        return true;
      } catch (err) {
        console.warn(`Could not import ${path.basename(file)}:`, err.message);
      }
    }
    return false;
  }

  /**
   * Persist the datastore. Writes are coalesced (many mutations per request) and flushed shortly
   * after the last change as one SQLite transaction.
   */
  save() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 150);
    this.saveTimer.unref?.();
  }

  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty || !this.storage) return;
    this.dirty = false;
    try {
      this.storage.save(this.data);
    } catch (err) {
      this.dirty = true;
      console.error('Failed to save to SQLite:', err);
    }
  }

  close() {
    this.flush();
    this.storage?.close();
    this.storage = null;
  }

  // Users
  getUserByEmail(email) {
    if (!email) return undefined;
    return this.data.users.find(u => u.email.toLowerCase() === email.toLowerCase());
  }

  getUserById(id) {
    return this.data.users.find(u => u.id === id);
  }

  getUserPasswordHash(userId) {
    return this.data.userPasswords[userId];
  }

  createUser(user, passwordHash) {
    this.data.users.push(user);
    this.data.userPasswords[user.id] = passwordHash;
    this.save();
    return user;
  }

  updateUser(id, updates) {
    const user = this.data.users.find(u => u.id === id);
    if (!user) return undefined;
    Object.assign(user, updates);
    this.save();
    return user;
  }

  // Workspaces / Projects
  getProjects(userId) {
    return this.data.projects.filter(p => p.userId === userId);
  }

  getProjectById(id, userId) {
    return this.data.projects.find(p => p.id === id && (!userId || p.userId === userId));
  }

  createProject(project) {
    this.data.projects.unshift(project);
    this.save();
    return project;
  }

  updateProject(id, updates) {
    const project = this.data.projects.find(p => p.id === id);
    if (!project) return undefined;
    Object.assign(project, updates, { updatedAt: new Date().toISOString() });
    this.save();
    return project;
  }

  deleteProject(id, userId) {
    const index = this.data.projects.findIndex(p => p.id === id && p.userId === userId);
    if (index === -1) return false;
    this.data.projects.splice(index, 1);
    this.data.reviews = this.data.reviews.filter(r => r.projectId !== id);
    this.data.findings = this.data.findings.filter(f => !f.id.startsWith(id));
    this.data.auditLogs = this.data.auditLogs.filter(a => a.projectId !== id);
    Object.keys(this.data.chatMessages).forEach(k => {
      if (k === id || k.startsWith(`${id}::`)) delete this.data.chatMessages[k];
    });
    this.data.recommendations = this.data.recommendations.filter(r => r.projectId !== id);
    this.save();
    return true;
  }

  // Reviews
  resetProjectReviewData(projectId) {
    this.data.reviews = this.data.reviews.filter(r => r.projectId !== projectId);
    this.data.recommendations = this.data.recommendations.filter(r => r.projectId !== projectId);
    this.data.findings = this.data.findings.filter(f => !f.id.startsWith(projectId));
    const project = this.data.projects.find(p => p.id === projectId);
    if (project) {
      delete project.baseline;
      delete project.snapshots;
    }
    this.save();
  }

  getReviews(projectId) {
    return this.data.reviews.filter(r => r.projectId === projectId).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  getReviewById(id) {
    return this.data.reviews.find(r => r.id === id);
  }

  createReview(review, label) {
    this.data.reviews.unshift(review);
    // The very first scan after a database is attached becomes the "before" baseline
    const project = this.data.projects.find(p => p.id === review.projectId);
    if (project) {
      const first = !(project.snapshots && project.snapshots.length);
      this.addSnapshot(review.projectId, review, label || (first ? 'Initial scan' : 'Re-scan'), first ? 'INITIAL' : 'SCAN');
    }
    this.save();
    return review;
  }

  /** Frozen, compact snapshot used for before/after comparisons. */
  buildBaseline(review) {
    const tables = (review.schemaSnapshot?.tables || []).map(t => ({
      name: t.name,
      rowCount: t.rowCount ?? 0,
      columns: (t.columns || []).map(c => c.name),
      indexes: (t.indexes || []).map(i => i.name),
      foreignKeys: (t.foreignKeys || []).length,
      primaryKey: t.primaryKey || []
    }));
    return {
      reviewId: review.id,
      capturedAt: review.createdAt,
      healthScore: review.healthScore,
      findings: (review.findings || []).map(f => ({
        id: f.id,
        title: f.title,
        severity: f.severity,
        category: f.category,
        databaseObject: f.databaseObject,
        status: f.status
      })),
      tables
    };
  }

  /**
   * Stores a point-in-time snapshot (score, findings, structure) so any two moments can be compared.
   * Identical consecutive states are not duplicated.
   */
  addSnapshot(projectId, review, label, kind = 'CHANGE') {
    const project = this.data.projects.find(p => p.id === projectId);
    if (!project || !review) return null;
    if (!project.snapshots) project.snapshots = [];

    const snap = this.buildBaseline(review);
    const open = snap.findings.filter(f => !['APPLIED', 'REJECTED', 'DISMISSED', 'ACKNOWLEDGED'].includes(f.status));
    snap.id = `SNAP-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    snap.label = label || 'Change';
    snap.kind = kind;
    snap.openCount = open.length;
    snap.signature = `${snap.healthScore?.overall}|${open.map(f => f.id).sort().join(',')}|${snap.tables.map(t => `${t.name}:${t.columns.length}:${t.indexes.length}`).join(',')}`;

    const last = project.snapshots[project.snapshots.length - 1];
    if (last && last.signature === snap.signature && kind !== 'INITIAL') return last;

    project.snapshots.push(snap);
    if (project.snapshots.length > 60) {
      project.snapshots = [project.snapshots[0], ...project.snapshots.slice(-59)];
    }
    this.save();
    return snap;
  }

  getSnapshots(projectId) {
    const project = this.data.projects.find(p => p.id === projectId);
    if (project?.snapshots?.length) return project.snapshots;
    // Projects created before snapshots existed: fall back to the stored baseline
    if (project?.baseline) return [{ ...project.baseline, id: 'SNAP-BASELINE', label: 'Initial scan', kind: 'INITIAL' }];
    return [];
  }

  getBaseline(projectId) {
    return this.data.projects.find(p => p.id === projectId)?.baseline || null;
  }

  setBaselineFromLatest(projectId) {
    const latest = this.getReviews(projectId)[0];
    const project = this.data.projects.find(p => p.id === projectId);
    if (!latest || !project) return null;
    project.baseline = this.buildBaseline(latest);
    this.save();
    return project.baseline;
  }

  // Findings
  getFindings(projectId) {
    const reviews = this.getReviews(projectId);
    if (reviews.length === 0) return [];
    return reviews[0].findings || [];
  }

  updateFinding(findingId, updates) {
    let found;
    for (const rev of this.data.reviews) {
      for (let i = 0; i < (rev.findings || []).length; i++) {
        if (rev.findings[i].id === findingId) {
          rev.findings[i] = { ...rev.findings[i], ...updates };
          found = rev.findings[i];
        }
      }
    }
    if (found) this.save();
    return found;
  }

  // Recommendations
  getRecommendations(projectId) {
    return this.data.recommendations.filter(r => r.projectId === projectId);
  }

  saveRecommendations(projectId, recs) {
    this.data.recommendations = [
      ...recs,
      ...this.data.recommendations.filter(r => r.projectId !== projectId)
    ];
    this.save();
  }

  updateRecommendation(id, updates) {
    const rec = this.data.recommendations.find(r => r.id === id);
    if (!rec) return undefined;
    Object.assign(rec, updates);
    if (updates.status === 'APPLIED' && rec.findingId) {
      this.updateFinding(rec.findingId, { status: 'APPLIED' });
    }
    this.save();
    return rec;
  }

  // ---- Database key helpers (segregate chat & audit history per connected database) ----
  slugify(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'database';
  }

  getDatabaseKey(projectId) {
    const project = this.data.projects.find(p => p.id === projectId);
    const cfg = project?.connectionConfig || {};
    const fileBase = cfg.filePath ? path.basename(cfg.filePath).replace(/^PRJ-\d+-\d+-/, '') : '';
    const raw = cfg.sampleId || cfg.name || fileBase || cfg.database || project?.databaseType || 'database';
    return this.slugify(raw);
  }

  formatDbKeyName(key) {
    return String(key || 'database')
      .split(/[_-]+/)
      .filter(Boolean)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ') || 'Database';
  }

  // Audit Logs
  getAuditLogs(projectId, databaseKey) {
    const activeKey = this.getDatabaseKey(projectId);
    return this.data.auditLogs
      .filter(a => {
        if (a.projectId !== projectId) return false;
        if (!databaseKey) return true;
        return (a.databaseKey || activeKey) === databaseKey;
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  getAuditDatabases(projectId) {
    const activeKey = this.getDatabaseKey(projectId);
    const counts = new Map();
    for (const log of this.data.auditLogs) {
      if (log.projectId !== projectId) continue;
      const key = log.databaseKey || activeKey;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    if (!counts.has(activeKey)) counts.set(activeKey, 0);
    return Array.from(counts.entries()).map(([key, count]) => ({
      key,
      name: this.formatDbKeyName(key),
      logCount: count,
      isActive: key === activeKey
    }));
  }

  addAuditLog(log) {
    const entry = { ...log };
    if (!entry.databaseKey && entry.projectId) {
      entry.databaseKey = this.getDatabaseKey(entry.projectId);
    }
    if (!entry.databaseName && entry.databaseKey) {
      entry.databaseName = this.formatDbKeyName(entry.databaseKey);
    }
    // Guarantee unique ids even when several logs are written within the same millisecond
    if (this.data.auditLogs.some(a => a.id === entry.id)) {
      entry.id = `${entry.id}-${Math.random().toString(36).slice(2, 6)}`;
    }
    this.data.auditLogs.unshift(entry);
    this.save();
  }

  // Chat Messages (scoped per project + database key)
  chatKey(projectId, databaseKey) {
    return databaseKey ? `${projectId}::${databaseKey}` : projectId;
  }

  getChatMessages(projectId, databaseKey) {
    return this.data.chatMessages[this.chatKey(projectId, databaseKey)] || [];
  }

  getChatDatabases(projectId) {
    const activeKey = this.getDatabaseKey(projectId);
    const prefix = `${projectId}::`;
    const keys = new Set([activeKey]);
    Object.keys(this.data.chatMessages).forEach(k => {
      if (k.startsWith(prefix)) keys.add(k.slice(prefix.length));
    });
    return Array.from(keys).map(key => ({
      key,
      name: this.formatDbKeyName(key),
      messageCount: (this.data.chatMessages[this.chatKey(projectId, key)] || []).length,
      isActive: key === activeKey
    }));
  }

  addChatMessage(projectId, message, databaseKey) {
    const k = this.chatKey(projectId, databaseKey);
    if (!this.data.chatMessages[k]) {
      this.data.chatMessages[k] = [];
    }
    this.data.chatMessages[k].push(message);
    this.save();
  }

  clearChatMessages(projectId, databaseKey) {
    this.data.chatMessages[this.chatKey(projectId, databaseKey)] = [];
    this.save();
  }

  // Settings
  getSettings() {
    return {
      ...defaultSettings,
      ...this.data.settings
    };
  }

  updateSettings(settings = {}) {
    const current = this.getSettings();
    const next = { ...current };

    if (typeof settings.ollamaBaseUrl === 'string') {
      next.ollamaBaseUrl = settings.ollamaBaseUrl.trim().replace(/\/+$/, '') || defaultSettings.ollamaBaseUrl;
    }
    if (typeof settings.ollamaModel === 'string') {
      next.ollamaModel = settings.ollamaModel.trim() || defaultSettings.ollamaModel;
    }
    if (typeof settings.maskPIIBeforeAI === 'boolean') next.maskPIIBeforeAI = settings.maskPIIBeforeAI;
    if (typeof settings.maskPii === 'boolean') next.maskPIIBeforeAI = settings.maskPii;
    if (typeof settings.strictFalsePositiveFiltering === 'boolean') {
      next.strictFalsePositiveFiltering = settings.strictFalsePositiveFiltering;
    }
    if (settings.maxProfileRows !== undefined) {
      const n = Number(settings.maxProfileRows);
      if (Number.isFinite(n) && n >= 10 && n <= 100000) next.maxProfileRows = Math.round(n);
    }
    if (settings.theme === 'light' || settings.theme === 'dark') next.theme = settings.theme;

    this.data.settings = next;
    this.save();
    return { ...next };
  }

  getProjectCount() {
    return this.data.projects.length;
  }
}

export const store = new Store();
