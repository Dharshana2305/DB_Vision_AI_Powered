/**
 * Utility functions for normalizing and preparing safe database remediation SQL statements.
 */
import { toMongoExecutable } from './mongoFix.js';
import { translateForDialect } from './dialect.js';

/** Prepares rollback SQL for the active engine (MongoDB gets translated operations). */
export function prepareExecutableRollback(rawSql, table = '', dbType = 'sqlite') {
  const cleaned = (rawSql || '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('--')).join('\n').trim();
  if (!cleaned) return '';
  if (dbType === 'mongodb') return toMongoExecutable(cleaned, (table || '').replace(/["`]/g, '').trim());
  if (['mysql', 'mariadb', 'postgres', 'postgresql'].includes(dbType)) return translateForDialect(cleaned, dbType, { table: (table || '').replace(/["`]/g, '').trim() });
  return cleaned;
}

export function prepareExecutableFix(
  rawSql,
  table = '',
  dbType = 'sqlite',
  schema = undefined
) {
  const cleanTable = (table || '').replace(/["`]/g, '').trim();

  const lines = (rawSql || '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('--'));

  let cleanSql = lines.join('\n').trim();

  // MongoDB: translate to native operations (indexes, field defaults, collections)
  if (dbType === 'mongodb') {
    const mongoOps = toMongoExecutable(cleanSql, cleanTable);
    return { executableSql: mongoOps, isGovernance: !mongoOps };
  }

  // If adding primary key via ALTER TABLE on SQLite
  if (
    dbType === 'sqlite' &&
    (/ALTER\s+TABLE\s+["`]?([^"`\s]+)["`]?\s+ADD\s+COLUMN\s+["`]?([^"`\s]+)["`]?\s+INTEGER\s+PRIMARY/i.test(cleanSql) ||
     /ALTER\s+TABLE\s+["`]?([^"`\s]+)["`]?\s+ADD\s+COLUMN\s+["`]?id["`]?/i.test(cleanSql))
  ) {
    const match = cleanSql.match(/ALTER\s+TABLE\s+["`]?([^"`\s]+)["`]?\s+ADD\s+COLUMN\s+["`]?([^"`\s]+)["`]?/i);
    const targetTable = (match?.[1] || cleanTable || 'target').replace(/["`]/g, '');
    const colName = (match?.[2] || 'id').replace(/["`]/g, '');
    cleanSql = `ALTER TABLE "${targetTable}" ADD COLUMN "${colName}" INTEGER;
UPDATE "${targetTable}" SET "${colName}" = rowid WHERE "${colName}" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "idx_${targetTable}_${colName}" ON "${targetTable}" ("${colName}");`;
  }

  // Handle pure SELECT queries (diagnostic/audit commands, not DDL mutations)
  if (/^\s*SELECT\b/i.test(cleanSql) && !/^\s*CREATE\b/i.test(cleanSql)) {
    if (cleanTable && /WHERE/i.test(cleanSql)) {
      cleanSql = `CREATE VIEW IF NOT EXISTS "v_${cleanTable}_verified" AS ${cleanSql.replace(/;\s*$/, '')};`;
    } else {
      return { executableSql: '', isGovernance: true };
    }
  }

  // Ensure CREATE INDEX statements include IF NOT EXISTS for idempotent execution
  if (/^CREATE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS)/i.test(cleanSql)) {
    cleanSql = cleanSql.replace(/^CREATE\s+INDEX\s+/i, 'CREATE INDEX IF NOT EXISTS ');
  }

  // Ensure CREATE UNIQUE INDEX includes IF NOT EXISTS
  if (/^CREATE\s+UNIQUE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS)/i.test(cleanSql)) {
    cleanSql = cleanSql.replace(/^CREATE\s+UNIQUE\s+INDEX\s+/i, 'CREATE UNIQUE INDEX IF NOT EXISTS ');
  }

  // Ensure CREATE TABLE includes IF NOT EXISTS
  if (/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/i.test(cleanSql)) {
    cleanSql = cleanSql.replace(/^CREATE\s+TABLE\s+/i, 'CREATE TABLE IF NOT EXISTS ');
  }

  // Ensure CREATE VIEW includes IF NOT EXISTS
  if (/^CREATE\s+VIEW\s+(?!IF\s+NOT\s+EXISTS)/i.test(cleanSql)) {
    cleanSql = cleanSql.replace(/^CREATE\s+VIEW\s+/i, 'CREATE VIEW IF NOT EXISTS ');
  }

  // MySQL / MariaDB / PostgreSQL: translate SQLite-style statements into the native dialect
  if (['mysql', 'mariadb', 'postgres', 'postgresql'].includes(dbType) && cleanSql) {
    cleanSql = translateForDialect(cleanSql, dbType, { schema, table: cleanTable });
  }

  const isGovernance = !cleanSql || cleanSql.length === 0;
  return { executableSql: cleanSql, isGovernance };
}

/**
 * Builds dialect-compliant SQL for recording policy/guidance approvals in _schema_governance.
 */
export function buildGovernanceSql(
  item,
  user = 'admin',
  dbType = 'sqlite'
) {
  const cleanTitle = (item.title || 'Architectural Policy').replace(/'/g, "''");
  const cleanGuidance = (item.guidance || item.description || item.recommendation || item.why || item.proposedOperation || 'Approved policy guidance').replace(/'/g, "''");
  const cleanUser = (user || 'admin').replace(/'/g, "''");
  const recId = (item.id || '').replace(/'/g, "''");
  const findingId = (item.findingId || item.id || '').replace(/'/g, "''");
  const now = new Date().toISOString();

  if (dbType === 'postgres' || dbType === 'postgresql') {
    return `CREATE TABLE IF NOT EXISTS _schema_governance (
  id SERIAL PRIMARY KEY,
  recommendation_id TEXT,
  finding_id TEXT,
  title TEXT,
  guidance TEXT,
  approved_by TEXT,
  approved_at TEXT,
  status TEXT
);
INSERT INTO _schema_governance (recommendation_id, finding_id, title, guidance, approved_by, approved_at, status)
VALUES ('${recId}', '${findingId}', '${cleanTitle}', '${cleanGuidance}', '${cleanUser}', '${now}', 'APPROVED');`;
  }

  if (dbType === 'mysql' || dbType === 'mariadb') {
    return `CREATE TABLE IF NOT EXISTS _schema_governance (
  id INT AUTO_INCREMENT PRIMARY KEY,
  recommendation_id VARCHAR(255),
  finding_id VARCHAR(255),
  title TEXT,
  guidance TEXT,
  approved_by VARCHAR(255),
  approved_at VARCHAR(100),
  status VARCHAR(50)
);
INSERT INTO _schema_governance (recommendation_id, finding_id, title, guidance, approved_by, approved_at, status)
VALUES ('${recId}', '${findingId}', '${cleanTitle}', '${cleanGuidance}', '${cleanUser}', '${now}', 'APPROVED');`;
  }

  return `CREATE TABLE IF NOT EXISTS _schema_governance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recommendation_id TEXT,
  finding_id TEXT,
  title TEXT,
  guidance TEXT,
  approved_by TEXT,
  approved_at TEXT,
  status TEXT
);
INSERT INTO _schema_governance (recommendation_id, finding_id, title, guidance, approved_by, approved_at, status)
VALUES ('${recId}', '${findingId}', '${cleanTitle}', '${cleanGuidance}', '${cleanUser}', '${now}', 'APPROVED');`;
}

export { splitSqlStatements } from './sqlSplit.js';
