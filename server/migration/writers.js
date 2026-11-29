/**
 * Target writers. All share the same small lifecycle:
 *   prepare(plan, { dropIfExists })  - preflight + create tables/collections
 *   insert(tablePlan, rows)          - rows: arrays of values (SQL) or documents (MongoDB)
 *   finalize()                       - indexes, foreign keys, sequences, commit
 *   abort()                          - best-effort cleanup after a failure
 *   close()
 * Writers push non-fatal problems to `this.warnings`.
 */
import { renderSqlDdl, quoteIdent } from './plan.js';
import { sqlLiteral, toExtendedJson } from './literals.js';

const msg = e => (e && e.message) || String(e);

class BaseWriter {
  constructor() {
    this.warnings = [];
  }
  async close() {}
  async abort() {}
}

/* ------------------------------------------------------------------ script dump */

export class ScriptWriter extends BaseWriter {
  constructor(dialect) {
    super();
    this.dialect = dialect;
    this.lines = [];
  }

  async prepare(plan, { dropIfExists = false } = {}) {
    this.plan = plan;
    this.ddl = renderSqlDdl(plan, this.dialect);
    const d = this.dialect;
    this.lines.push(
      '-- =======================================================',
      '-- DB Vision AI - database conversion script',
      `-- ${plan.sourceEngine} -> ${d}`,
      `-- Generated: ${new Date().toISOString()}`,
      '-- ======================================================='
    );
    if (d === 'mysql') this.lines.push('SET NAMES utf8mb4;', 'SET FOREIGN_KEY_CHECKS=0;');
    if (d === 'sqlite') this.lines.push('PRAGMA foreign_keys=OFF;', 'BEGIN TRANSACTION;');
    if (d === 'postgres') this.lines.push('BEGIN;');
    this.lines.push('');
    for (const t of this.ddl.tables) {
      if (dropIfExists) this.lines.push(t.drop);
      this.lines.push(t.create, '');
    }
  }

  async insert(t, rows) {
    const cols = t.columns.map(c => quoteIdent(c.name, this.dialect)).join(', ');
    const head = `INSERT INTO ${quoteIdent(t.name, this.dialect)} (${cols}) VALUES`;
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100).map(r => `  (${r.map(v => sqlLiteral(v, this.dialect)).join(', ')})`);
      this.lines.push(`${head}\n${chunk.join(',\n')};`);
    }
  }

  async finalize() {
    this.lines.push('', ...this.ddl.indexes);
    this.lines.push(...this.ddl.foreignKeys.map(f => f.sql));
    this.lines.push(...this.ddl.post);
    if (this.dialect === 'mysql') this.lines.push('SET FOREIGN_KEY_CHECKS=1;');
    if (this.dialect === 'sqlite') this.lines.push('COMMIT;', 'PRAGMA foreign_keys=ON;');
    if (this.dialect === 'postgres') this.lines.push('COMMIT;');
  }

  result() {
    return { filename: `converted-${this.plan.sourceEngine}-to-${this.dialect}.sql`, contentType: 'application/sql', body: Buffer.from(this.lines.join('\n') + '\n', 'utf8') };
  }
}

/* ------------------------------------------------------------------ SQLite (file) */

export class SqliteWriter extends BaseWriter {
  /** @param {{ createDatabase?: () => Promise<object> }} [opts] injectable for tests */
  constructor(opts = {}) {
    super();
    this.createDatabase = opts.createDatabase || (async () => {
      const mod = await import('sql.js');
      const SQL = await (mod.default || mod)();
      return new SQL.Database();
    });
    this.db = null;
  }

  async prepare(plan) {
    this.plan = plan;
    this.ddl = renderSqlDdl(plan, 'sqlite');
    this.db = await this.createDatabase();
    this.db.exec('PRAGMA foreign_keys = OFF;');
    this.db.exec('BEGIN;');
    for (const t of this.ddl.tables) this.db.exec(t.create);
    this.stmts = new Map();
  }

  async insert(t, rows) {
    let stmt = this.stmts.get(t.name);
    if (!stmt) {
      const cols = t.columns.map(c => quoteIdent(c.name, 'sqlite')).join(', ');
      stmt = this.db.prepare(`INSERT INTO ${quoteIdent(t.name, 'sqlite')} (${cols}) VALUES (${t.columns.map(() => '?').join(', ')})`);
      this.stmts.set(t.name, stmt);
    }
    for (const r of rows) stmt.run(r);
  }

  async finalize() {
    for (const s of this.stmts.values()) s.free();
    this.stmts.clear();
    for (const sql of this.ddl.indexes) {
      try { this.db.exec(sql); } catch (e) { this.warnings.push(`Index skipped: ${msg(e)}`); }
    }
    this.db.exec('COMMIT;');
  }

  async abort() {
    try { this.db?.exec('ROLLBACK;'); } catch { /* ignore */ }
  }

  async close() {
    try { this.db?.close(); } catch { /* ignore */ }
  }

  result() {
    return { filename: `converted-${this.plan.sourceEngine}-to-sqlite.sqlite`, contentType: 'application/x-sqlite3', body: Buffer.from(this.db.export()) };
  }
}

/* ------------------------------------------------------------------ MySQL (live) */

export class MySqlWriter extends BaseWriter {
  constructor(adapter) {
    super();
    this.adapter = adapter;
    this.created = [];
  }
  get conn() {
    return this.adapter.connection;
  }

  async prepare(plan, { dropIfExists = false } = {}) {
    this.ddl = renderSqlDdl(plan, 'mysql');
    const [rows] = await this.conn.query('SHOW TABLES');
    const existing = new Set(rows.map(r => String(Object.values(r)[0]).toLowerCase()));
    const conflicts = plan.tables.filter(t => existing.has(t.name.toLowerCase())).map(t => t.name);
    if (conflicts.length && !dropIfExists) {
      throw new Error(`Target database already contains: ${conflicts.join(', ')}. Enable "replace existing tables" or choose an empty database.`);
    }
    await this.conn.query('SET FOREIGN_KEY_CHECKS=0');
    await this.conn.query("SET SESSION sql_mode = CONCAT_WS(',', @@sql_mode, 'NO_AUTO_VALUE_ON_ZERO')");
    for (const t of this.ddl.tables) {
      if (conflicts.includes(t.name)) await this.conn.query(t.drop);
      await this.conn.query(t.create);
      this.created.push(t);
    }
  }

  async insert(t, rows) {
    const cols = t.columns.map(c => quoteIdent(c.name, 'mysql')).join(', ');
    const sql = `INSERT INTO ${quoteIdent(t.name, 'mysql')} (${cols}) VALUES ?`;
    for (let i = 0; i < rows.length; i += 500) await this.conn.query(sql, [rows.slice(i, i + 500)]);
  }

  async finalize() {
    for (const sql of this.ddl.indexes) {
      try { await this.conn.query(sql); } catch (e) { this.warnings.push(`Index skipped: ${msg(e)}`); }
    }
    await this.conn.query('SET FOREIGN_KEY_CHECKS=1');
    for (const fk of this.ddl.foreignKeys) {
      try { await this.conn.query(fk.sql); } catch (e) { this.warnings.push(`Foreign key ${fk.constraint} skipped: ${msg(e)}`); }
    }
  }

  async abort() {
    try {
      await this.conn.query('SET FOREIGN_KEY_CHECKS=0');
      for (const t of this.created) await this.conn.query(t.drop);
      await this.conn.query('SET FOREIGN_KEY_CHECKS=1');
    } catch { /* best effort */ }
  }

  async close() {
    await this.adapter.disconnect?.();
  }
}

/* ------------------------------------------------------------------ PostgreSQL (live) */

export class PgWriter extends BaseWriter {
  constructor(adapter) {
    super();
    this.adapter = adapter;
    this.inTx = false;
  }
  get client() {
    return this.adapter.client;
  }

  async prepare(plan, { dropIfExists = false } = {}) {
    this.ddl = renderSqlDdl(plan, 'postgres');
    const res = await this.client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'");
    const existing = new Set(res.rows.map(r => String(r.table_name).toLowerCase()));
    const conflicts = plan.tables.filter(t => existing.has(t.name.toLowerCase())).map(t => t.name);
    if (conflicts.length && !dropIfExists) {
      throw new Error(`Target database already contains: ${conflicts.join(', ')}. Enable "replace existing tables" or choose an empty database.`);
    }
    await this.client.query('BEGIN');
    this.inTx = true;
    for (const t of this.ddl.tables) {
      if (conflicts.includes(t.name)) await this.client.query(t.drop);
      await this.client.query(t.create);
    }
  }

  async insert(t, rows) {
    const cols = t.columns.map(c => quoteIdent(c.name, 'postgres')).join(', ');
    const per = Math.max(1, Math.min(500, Math.floor(60000 / t.columns.length)));
    for (let i = 0; i < rows.length; i += per) {
      const chunk = rows.slice(i, i + per);
      const values = [];
      const tuples = chunk.map((r, ri) => {
        const ph = r.map((v, ci) => {
          values.push(v);
          return `$${ri * r.length + ci + 1}`;
        });
        return `(${ph.join(', ')})`;
      });
      await this.client.query(`INSERT INTO ${quoteIdent(t.name, 'postgres')} (${cols}) VALUES ${tuples.join(', ')}`, values);
    }
  }

  async finalize() {
    for (const sql of this.ddl.indexes) await this.client.query(sql);
    let n = 0;
    for (const fk of this.ddl.foreignKeys) {
      const sp = `fk_sp_${n++}`;
      await this.client.query(`SAVEPOINT ${sp}`);
      try {
        await this.client.query(fk.sql);
        await this.client.query(`RELEASE SAVEPOINT ${sp}`);
      } catch (e) {
        await this.client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        this.warnings.push(`Foreign key ${fk.constraint} skipped: ${msg(e)}`);
      }
    }
    for (const sql of this.ddl.post) await this.client.query(sql);
    await this.client.query('COMMIT');
    this.inTx = false;
  }

  async abort() {
    if (this.inTx) {
      try { await this.client.query('ROLLBACK'); } catch { /* ignore */ }
      this.inTx = false;
    }
  }

  async close() {
    await this.adapter.disconnect?.();
  }
}

/* ------------------------------------------------------------------ MongoDB (live) */

export class MongoWriter extends BaseWriter {
  constructor(adapter) {
    super();
    this.adapter = adapter;
    this.created = [];
  }
  get db() {
    return this.adapter.client.db(this.adapter.getDbName('test'));
  }

  async prepare(plan, { dropIfExists = false } = {}) {
    this.plan = plan;
    const existing = new Set((await this.db.listCollections().toArray()).map(c => c.name));
    const conflicts = plan.collections.filter(c => existing.has(c.name)).map(c => c.name);
    if (conflicts.length && !dropIfExists) {
      throw new Error(`Target database already contains collections: ${conflicts.join(', ')}. Enable "replace existing" or choose an empty database.`);
    }
    for (const c of plan.collections) {
      if (conflicts.includes(c.name)) await this.db.collection(c.name).drop();
      await this.db.createCollection(c.name);
      this.created.push(c.name);
    }
  }

  async insert(c, docs) {
    for (let i = 0; i < docs.length; i += 1000) await this.db.collection(c.name).insertMany(docs.slice(i, i + 1000));
  }

  async finalize() {
    for (const c of this.plan.collections) {
      for (const idx of c.indexes) {
        const key = Object.fromEntries(idx.fields.map(f => [f, 1]));
        try {
          await this.db.collection(c.name).createIndex(key, { unique: idx.unique });
        } catch (e) {
          this.warnings.push(`Index on ${c.name}(${idx.fields.join(', ')}) skipped: ${msg(e)}`);
        }
      }
    }
  }

  async abort() {
    for (const name of this.created) {
      try { await this.db.collection(name).drop(); } catch { /* ignore */ }
    }
  }

  async close() {
    await this.adapter.disconnect?.();
  }
}

/* ------------------------------------------------------------------ MongoDB (JSON export) */

export class MongoJsonWriter extends BaseWriter {
  constructor() {
    super();
    this.data = {};
  }
  async prepare(plan) {
    this.plan = plan;
    for (const c of plan.collections) this.data[c.name] = { indexes: c.indexes.map(i => ({ fields: i.fields, unique: i.unique })), documents: [] };
  }
  async insert(c, docs) {
    for (const d of docs) this.data[c.name].documents.push(d);
  }
  async finalize() {}
  result() {
    return {
      filename: `converted-${this.plan.sourceEngine}-to-mongodb.json`,
      contentType: 'application/json',
      body: Buffer.from(toExtendedJson({ generatedAt: new Date().toISOString(), source: this.plan.sourceEngine, collections: this.data }), 'utf8')
    };
  }
}
