/**
 * Orchestrates a database conversion: describe source -> plan -> write target.
 * Pure orchestration; drivers are only touched through readers/writers (and lazily in openTarget).
 */
import crypto from 'crypto';
import { createReader } from './readers.js';
import { buildSqlPlan, buildMongoPlan, renderSqlDdl } from './plan.js';
import { coerceValue, normalizeEngine, renderType, ENGINE_LABELS, SUPPORTED_PAIRS } from './typeMap.js';
import { ScriptWriter, SqliteWriter, MySqlWriter, PgWriter, MongoWriter, MongoJsonWriter } from './writers.js';

export { SUPPORTED_PAIRS, ENGINE_LABELS };

export function assertSupportedPair(sourceEngine, targetEngine) {
  if (!sourceEngine) throw new Error('The connected database type is not supported for conversion.');
  if (!targetEngine) throw new Error('Unknown target database type.');
  if (sourceEngine === targetEngine) {
    throw new Error(`Source and target are both ${ENGINE_LABELS[sourceEngine]}. Choose a different target engine.`);
  }
}

export function buildPlan(source, targetEngine) {
  return targetEngine === 'mongodb' ? buildMongoPlan(source) : buildSqlPlan(source, targetEngine);
}

/* ------------------------------------------------------------------ preview */

export async function previewMigration(adapter, targetType) {
  const reader = createReader(adapter);
  const target = normalizeEngine(targetType);
  assertSupportedPair(reader.engine, target);

  const source = await reader.describe();
  const plan = buildPlan(source, target);

  let script = '';
  let tables;
  if (plan.kind === 'sql') {
    const ddl = renderSqlDdl(plan, target);
    script = [...ddl.tables.map(t => t.create), ...ddl.indexes, ...ddl.foreignKeys.map(f => f.sql)].join('\n\n');
    tables = plan.tables.map(t => ({
      name: t.name,
      rows: t.rowCount,
      columns: t.columns.map(c => {
        const src = source.tables.find(s => s.name === t.sourceName)?.columns.find(x => (x.sourceName ?? x.name) === c.sourceName);
        return {
          name: c.name,
          from: src?.rawType || c.canon.base,
          to: renderType(c.canon, target, { indexed: t.keyCols.includes(c.name) }) + (c.autoIncrement ? ' (auto-increment)' : '')
        };
      }),
      primaryKey: t.primaryKey,
      foreignKeys: t.foreignKeys.length,
      indexes: t.indexes.length
    }));
  } else {
    tables = plan.collections.map(c => ({
      name: c.name,
      rows: c.rowCount,
      columns: c.columns.map(col => ({
        name: c.idColumn === col ? `_id (from ${col.name})` : col.name,
        from: source.tables.find(s => s.name === c.name)?.columns.find(x => x.name === col.sourceName)?.rawType || col.canon.base,
        to: col.canon.base
      })),
      primaryKey: c.idColumn ? ['_id'] : [],
      foreignKeys: 0,
      indexes: c.indexes.length
    }));
    script = '// Each table becomes a collection; a single-column primary key becomes _id.';
  }

  return {
    source: { engine: reader.engine, label: ENGINE_LABELS[reader.engine], databaseName: source.databaseName },
    target: { engine: target, label: ENGINE_LABELS[target] },
    totals: {
      tables: tables.length,
      rows: tables.reduce((n, t) => n + (t.rows || 0), 0)
    },
    tables,
    script,
    warnings: plan.warnings
  };
}

/* ------------------------------------------------------------------ run */

function convertRow(plan, tablePlan, row, targetEngine) {
  if (plan.kind === 'sql') {
    return tablePlan.columns.map(c => coerceValue(row[c.sourceName], c.canon, targetEngine));
  }
  const doc = {};
  for (const c of tablePlan.columns) {
    const v = coerceValue(row[c.sourceName], c.canon, 'mongodb');
    if (tablePlan.idColumn === c) doc._id = v;
    else doc[c.name] = v;
  }
  return doc;
}

/**
 * @param {object}   args
 * @param {object}   args.adapter       connected source adapter
 * @param {string}   args.targetType
 * @param {object}   args.writer        see writers.js
 * @param {object}   [args.options]     { dropIfExists, batchSize }
 * @param {Function} [args.onProgress]  (progress) => void
 */
export async function runMigration({ adapter, targetType, writer, options = {}, onProgress = () => {} }) {
  const reader = createReader(adapter);
  const target = normalizeEngine(targetType);
  assertSupportedPair(reader.engine, target);
  const batchSize = options.batchSize || 1000;

  const progress = { phase: 'reading schema', tables: [], currentTable: null };
  const emit = () => onProgress(JSON.parse(JSON.stringify(progress)));
  emit();

  try {
    const source = await reader.describe();
    const plan = buildPlan(source, target);
    const items = plan.kind === 'sql' ? plan.tables : plan.collections;
    const byName = new Map(items.map(t => [t.name, t]));
    const srcBy = new Map(source.tables.map(t => [t.name, t]));

    progress.tables = plan.order.map(n => ({ name: n, total: byName.get(n).rowCount || 0, done: 0, status: 'pending' }));
    progress.phase = 'creating schema';
    emit();
    await writer.prepare(plan, { dropIfExists: Boolean(options.dropIfExists) });

    progress.phase = 'copying data';
    for (const name of plan.order) {
      const tp = byName.get(name);
      const src = srcBy.get(plan.kind === 'sql' ? tp.sourceName : tp.name);
      const row = progress.tables.find(t => t.name === name);
      row.status = 'running';
      progress.currentTable = name;
      emit();
      try {
        for await (const batch of reader.rows(src, { batchSize })) {
          const converted = batch.map(r => convertRow(plan, tp, r, target));
          await writer.insert(tp, converted);
          row.done += batch.length;
          emit();
        }
      } catch (e) {
        throw new Error(`Copying "${name}" failed after ${row.done} rows: ${e.message}`);
      }
      row.status = 'done';
      emit();
    }

    progress.phase = 'finishing (indexes & constraints)';
    progress.currentTable = null;
    emit();
    await writer.finalize();
    // Capture downloadable output before the writer is closed (SQLite export needs the open db)
    const file = typeof writer.result === 'function' ? writer.result() : null;

    progress.phase = 'done';
    emit();
    return {
      file,
      plan,
      warnings: [...plan.warnings, ...writer.warnings],
      tables: progress.tables
    };
  } catch (err) {
    await writer.abort?.();
    throw err;
  } finally {
    await writer.close?.();
  }
}

/* ------------------------------------------------------------------ target connection */

export async function openTargetAdapter(cfg, encrypt) {
  const type = normalizeEngine(cfg?.type);
  if (!type || type === 'sqlite') throw new Error('A live target connection is only available for MySQL, PostgreSQL and MongoDB.');
  if (!cfg.connectionString && !cfg.host && type !== 'mongodb') throw new Error('Target host is required.');
  if (!cfg.connectionString && !(cfg.databaseName || cfg.database)) throw new Error('Target database name is required.');

  const config = { ...cfg, password: cfg.password ? encrypt(cfg.password) : undefined };
  let adapter;
  if (type === 'mysql') {
    const { MySQLAdapter } = await import('../adapters/SQLAdapters.js');
    adapter = new MySQLAdapter(config);
  } else if (type === 'postgres') {
    const { PostgreSQLAdapter } = await import('../adapters/SQLAdapters.js');
    adapter = new PostgreSQLAdapter(config);
  } else {
    const { MongoDBAdapter } = await import('../adapters/NoSQLAdapters.js');
    adapter = new MongoDBAdapter(config);
  }
  await adapter.connect();
  return adapter;
}

export function createDownloadWriter(targetEngine) {
  if (targetEngine === 'sqlite') return new SqliteWriter();
  if (targetEngine === 'mongodb') return new MongoJsonWriter();
  return new ScriptWriter(targetEngine);
}

export async function createLiveWriter(targetEngine, adapter) {
  if (targetEngine === 'mysql') return new MySqlWriter(adapter);
  if (targetEngine === 'postgres') return new PgWriter(adapter);
  return new MongoWriter(adapter);
}

/* ------------------------------------------------------------------ job registry */

const jobs = new Map();
const JOB_TTL_MS = 60 * 60 * 1000;

function sweep() {
  const now = Date.now();
  for (const [id, j] of jobs) if (now - j.startedAt > JOB_TTL_MS) jobs.delete(id);
}

export function getJob(id) {
  return jobs.get(id);
}

/** Starts a background job and returns its id immediately. */
export function startJob({ projectId, userId, mode, targetType, run }) {
  sweep();
  const id = crypto.randomUUID();
  const job = {
    id,
    projectId,
    userId,
    mode,
    target: normalizeEngine(targetType),
    status: 'running',
    progress: null,
    warnings: [],
    error: null,
    file: null,
    startedAt: Date.now(),
    finishedAt: null
  };
  jobs.set(id, job);

  Promise.resolve()
    .then(() => run(p => { job.progress = p; }, job))
    .then(res => {
      job.warnings = res.warnings || [];
      job.file = res.file || null;
      job.status = 'done';
    })
    .catch(err => {
      job.status = 'error';
      job.error = err.message || 'Conversion failed';
    })
    .finally(() => { job.finishedAt = Date.now(); });

  return job;
}

export function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    mode: job.mode,
    target: job.target,
    progress: job.progress,
    warnings: job.warnings,
    error: job.error,
    hasFile: Boolean(job.file),
    filename: job.file?.filename,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt
  };
}
