/**
 * Type system for cross-database migration.
 *
 * Every source column type is first normalised into a small "canonical" type
 * ({ base, length, precision, scale }). The canonical type is then rendered for the
 * target engine. Going through one canonical form means we only need N readers + N
 * renderers instead of N x N hand-written conversions.
 *
 * Engines: 'mysql' | 'postgres' | 'sqlite' | 'mongodb'
 */

export const ENGINES = ['mysql', 'postgres', 'sqlite', 'mongodb'];

export function normalizeEngine(type) {
  const t = String(type || '').toLowerCase();
  if (t === 'mariadb' || t === 'mysql') return 'mysql';
  if (t === 'postgres' || t === 'postgresql' || t === 'pg') return 'postgres';
  if (t === 'sqlite' || t === 'sqlite3') return 'sqlite';
  if (t === 'mongodb' || t === 'mongo') return 'mongodb';
  return null;
}

export const ENGINE_LABELS = {
  mysql: 'MySQL',
  postgres: 'PostgreSQL',
  sqlite: 'SQLite',
  mongodb: 'MongoDB'
};

/** All 12 supported directed conversions. */
export const SUPPORTED_PAIRS = ENGINES.flatMap(from =>
  ENGINES.filter(to => to !== from).map(to => ({ from, to }))
);

const INT_BASES = new Set(['smallint', 'integer', 'bigint']);
export const isIntegerBase = base => INT_BASES.has(base);
export const isTextBase = base => ['text', 'varchar', 'char', 'uuid'].includes(base);

/**
 * Normalise a source column type to the canonical form.
 * @param {string} raw    declared type, e.g. "VARCHAR(255)", "tinyint(1)", "DOUBLE PRECISION"
 * @param {object} meta   optional hints { fullType, length, precision, scale, needsBigint }
 * @returns {{base:string,length?:number,precision?:number,scale?:number,note?:string}}
 */
export function toCanonical(raw, engine, meta = {}) {
  const full = String(meta.fullType || raw || '').trim().toLowerCase();
  const unsigned = /\bunsigned\b/.test(full);
  const nums = full.match(/\(\s*(\d+)\s*(?:,\s*(\d+))?\s*\)/);
  const base = String(raw || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\b(unsigned|signed|zerofill)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const len = meta.length ?? (nums ? Number(nums[1]) : undefined);
  const precision = meta.precision ?? (nums ? Number(nums[1]) : undefined);
  const scale = meta.scale ?? (nums && nums[2] !== undefined ? Number(nums[2]) : undefined);

  // MySQL has no boolean: TINYINT(1) is the convention.
  if (engine === 'mysql' && /^tinyint\(1\)/.test(full)) return { base: 'boolean' };

  switch (base) {
    case 'tinyint':
    case 'smallint':
    case 'int2':
    case 'smallserial':
    case 'year':
      return { base: 'smallint' };
    case 'mediumint':
      return { base: 'integer' };
    case 'int':
    case 'integer':
    case 'int4':
    case 'serial':
    case 'serial4':
      if (unsigned) return { base: 'bigint' };
      if (engine === 'sqlite') return { base: meta.needsBigint ? 'bigint' : 'integer' };
      return { base: 'integer' };
    case 'bigint':
    case 'int8':
    case 'bigserial':
    case 'serial8':
      return { base: 'bigint' };
    case 'decimal':
    case 'numeric':
    case 'dec':
    case 'fixed':
      return precision
        ? { base: 'decimal', precision, scale: scale ?? 0 }
        : { base: 'decimal', precision: 38, scale: 10, note: 'unconstrained numeric mapped to DECIMAL(38,10)' };
    case 'money':
    case 'smallmoney':
      return { base: 'decimal', precision: 19, scale: 4 };
    case 'float':
    case 'float4':
    case 'real':
      return { base: 'float' };
    case 'double':
    case 'double precision':
    case 'float8':
      return { base: 'double' };
    case 'bool':
    case 'boolean':
      return { base: 'boolean' };
    case 'bit':
      return len && len > 1 ? { base: 'binary' } : { base: 'boolean' };
    case 'char':
    case 'character':
    case 'bpchar':
    case 'nchar':
      return { base: 'char', length: len || 1 };
    case 'varchar':
    case 'character varying':
    case 'nvarchar':
    case 'varchar2':
    case 'nvarchar2':
    case 'varying character':
    case 'native character':
      return len ? { base: 'varchar', length: len } : { base: 'text' };
    case 'text':
    case 'tinytext':
    case 'mediumtext':
    case 'longtext':
    case 'clob':
    case 'citext':
    case 'ntext':
    case 'name':
      return { base: 'text' };
    case 'date':
      return { base: 'date' };
    case 'time':
    case 'timetz':
    case 'time without time zone':
    case 'time with time zone':
      return { base: 'time' };
    case 'datetime':
    case 'datetime2':
    case 'smalldatetime':
    case 'timestamp':
    case 'timestamptz':
    case 'timestamp without time zone':
    case 'timestamp with time zone':
      return { base: 'datetime' };
    case 'interval':
      return { base: 'varchar', length: 64, note: 'INTERVAL stored as text' };
    case 'json':
    case 'jsonb':
      return { base: 'json' };
    case 'uuid':
    case 'uniqueidentifier':
      return { base: 'uuid' };
    case 'blob':
    case 'tinyblob':
    case 'mediumblob':
    case 'longblob':
    case 'bytea':
    case 'binary':
    case 'varbinary':
    case 'image':
      return { base: 'binary' };
    case 'enum':
      return { base: 'varchar', length: 255, note: 'ENUM converted to VARCHAR (allowed values are not enforced)' };
    case 'set':
      return { base: 'text', note: 'SET converted to TEXT' };
    case 'array':
      return { base: 'json', note: 'array column stored as JSON' };
    case 'user-defined':
      return { base: 'text', note: 'user-defined type stored as text' };
    default:
      break;
  }

  if (base.endsWith('[]') || base.startsWith('_')) return { base: 'json', note: 'array column stored as JSON' };

  // SQLite type affinity rules (also a sensible fallback for unknown names)
  if (base.includes('int')) return { base: meta.needsBigint ? 'bigint' : 'integer' };
  if (/char|clob|text/.test(base)) return { base: 'text' };
  if (base === '' || base.includes('blob')) return base === '' ? { base: 'text' } : { base: 'binary' };
  if (/real|floa|doub/.test(base)) return { base: 'double' };
  if (/bool/.test(base)) return { base: 'boolean' };
  if (/date|time/.test(base)) return { base: 'datetime' };
  if (/num|dec/.test(base)) return { base: 'decimal', precision: 38, scale: 10, note: `${raw} mapped to DECIMAL(38,10)` };
  return { base: 'text', note: `unknown type "${raw}" stored as text` };
}

/**
 * Render a canonical type for a target SQL engine.
 * ctx: { indexed?: boolean }  - text/binary used in keys cannot be unbounded in MySQL
 */
export function renderType(c, target, ctx = {}) {
  const indexed = Boolean(ctx.indexed);
  const b = c.base;

  if (target === 'mysql') {
    switch (b) {
      case 'smallint': return 'SMALLINT';
      case 'integer': return 'INT';
      case 'bigint': return 'BIGINT';
      case 'decimal': return `DECIMAL(${Math.min(c.precision || 38, 65)},${Math.min(c.scale ?? 0, 30)})`;
      case 'float': return 'FLOAT';
      case 'double': return 'DOUBLE';
      case 'boolean': return 'TINYINT(1)';
      case 'char': return `CHAR(${Math.min(c.length || 1, 255)})`;
      case 'varchar':
        if (c.length > 16000) return indexed ? 'VARCHAR(255)' : 'LONGTEXT';
        return `VARCHAR(${c.length})`;
      case 'text': return indexed ? 'VARCHAR(255)' : 'LONGTEXT';
      case 'date': return 'DATE';
      case 'time': return 'TIME(6)';
      case 'datetime': return 'DATETIME(6)';
      case 'json': return 'JSON';
      case 'uuid': return 'CHAR(36)';
      case 'binary': return indexed ? 'VARBINARY(255)' : 'LONGBLOB';
      default: return 'LONGTEXT';
    }
  }

  if (target === 'postgres') {
    switch (b) {
      case 'smallint': return 'SMALLINT';
      case 'integer': return 'INTEGER';
      case 'bigint': return 'BIGINT';
      case 'decimal': return `NUMERIC(${Math.min(c.precision || 38, 1000)},${c.scale ?? 0})`;
      case 'float': return 'REAL';
      case 'double': return 'DOUBLE PRECISION';
      case 'boolean': return 'BOOLEAN';
      case 'char': return `CHAR(${c.length || 1})`;
      case 'varchar': return `VARCHAR(${c.length})`;
      case 'text': return 'TEXT';
      case 'date': return 'DATE';
      case 'time': return 'TIME';
      case 'datetime': return 'TIMESTAMP';
      case 'json': return 'JSONB';
      case 'uuid': return 'UUID';
      case 'binary': return 'BYTEA';
      default: return 'TEXT';
    }
  }

  // sqlite: keep declared names informative; affinity rules decide storage
  switch (b) {
    case 'smallint':
    case 'integer':
    case 'bigint': return 'INTEGER';
    case 'decimal': return `NUMERIC(${c.precision || 38},${c.scale ?? 0})`;
    case 'float':
    case 'double': return 'REAL';
    case 'boolean': return 'BOOLEAN';
    case 'char': return `CHAR(${c.length || 1})`;
    case 'varchar': return `VARCHAR(${c.length})`;
    case 'text': return 'TEXT';
    case 'date': return 'DATE';
    case 'time': return 'TIME';
    case 'datetime': return 'DATETIME';
    case 'json': return 'TEXT';
    case 'uuid': return 'TEXT';
    case 'binary': return 'BLOB';
    default: return 'TEXT';
  }
}

/* ------------------------------------------------------------------ defaults */

const NOW_RE = /^\(?\s*(current_timestamp(\(\d*\))?|now\(\)|localtimestamp(\(\d*\))?|datetime\('now'\)|strftime\(.*\))\s*\)?$/i;

/**
 * Translate a source default expression to a portable form.
 * Returns { kind:'none' } | { kind:'now' } | { kind:'literal', value } | { kind:'dropped', reason }
 */
export function normalizeDefault(raw, engine, canon) {
  if (raw === undefined || raw === null) return { kind: 'none' };
  let s = String(raw).trim();
  if (s === '' || /^null(::.*)?$/i.test(s)) return { kind: 'none' };
  if (/^nextval\(/i.test(s)) return { kind: 'none' }; // sequence -> auto-increment handled separately
  if (NOW_RE.test(s)) return canon.base === 'datetime' ? { kind: 'now' } : { kind: 'dropped', reason: `default ${s}` };

  // quoted string, optionally with a PostgreSQL cast: 'abc'::character varying
  const q = s.match(/^\(?\s*'((?:[^']|'')*)'(?:::[\w\s."\[\]]+)?\s*\)?$/);
  let value;
  let wasQuoted = false;
  if (q) {
    value = q[1].replace(/''/g, "'");
    wasQuoted = true;
  } else if (/^"(.*)"$/.test(s)) {
    value = s.slice(1, -1);
    wasQuoted = true;
  } else if (/^-?\d+(\.\d+)?(::\w+)?$/.test(s)) {
    value = s.replace(/::\w+$/, '');
  } else if (/^(true|false)$/i.test(s)) {
    value = s.toLowerCase();
  } else if (engine === 'mysql' && !/[()]/.test(s)) {
    // MySQL reports plain text defaults without quotes
    value = s;
    wasQuoted = true;
  } else {
    return { kind: 'dropped', reason: `default ${s}` };
  }

  switch (canon.base) {
    case 'boolean': {
      const v = String(value).toLowerCase();
      if (['1', 'true', 't', 'y'].includes(v)) return { kind: 'literal', value: true };
      if (['0', 'false', 'f', 'n'].includes(v)) return { kind: 'literal', value: false };
      return { kind: 'dropped', reason: `default ${s}` };
    }
    case 'smallint':
    case 'integer':
    case 'bigint':
    case 'decimal':
    case 'float':
    case 'double':
      return /^-?\d+(\.\d+)?$/.test(String(value))
        ? { kind: 'literal', value: Number(value) }
        : { kind: 'dropped', reason: `default ${s}` };
    default:
      if (wasQuoted || canon.base !== 'binary') return { kind: 'literal', value: String(value) };
      return { kind: 'dropped', reason: `default ${s}` };
  }
}

/* ------------------------------------------------------------------ values */

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** Local-time formatting: drivers read/write Date objects in local time, so we stay consistent. */
export function formatDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function formatTime(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
export function formatDateTime(d) {
  return `${formatDate(d)} ${formatTime(d)}`;
}

function toBuffer(v) {
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v);
  if (v && typeof v === 'object' && v._bsontype === 'Binary' && v.buffer) return Buffer.from(v.buffer);
  if (typeof v === 'string') return Buffer.from(v, 'utf8');
  return Buffer.from(String(v), 'utf8');
}

function jsonSafe(v) {
  return JSON.stringify(v, (_k, x) => {
    if (typeof x === 'bigint') return x.toString();
    if (Buffer.isBuffer(x)) return x.toString('base64');
    if (x && x._bsontype === 'ObjectId') return x.toString();
    return x;
  });
}

/**
 * Convert a value read from any source into what the target expects for the canonical type.
 * target: 'mysql' | 'postgres' | 'sqlite' | 'mongodb'
 */
export function coerceValue(v, canon, target) {
  if (v === undefined || v === null) return null;
  const base = canon.base;

  if (typeof v === 'object' && v._bsontype === 'ObjectId') v = v.toString();
  if (typeof v === 'bigint') v = v.toString();

  switch (base) {
    case 'boolean': {
      let b;
      if (typeof v === 'boolean') b = v;
      else if (typeof v === 'number') b = v !== 0;
      else if (Buffer.isBuffer(v)) b = v.length > 0 && v[0] !== 0;
      else b = ['1', 'true', 't', 'y', 'yes'].includes(String(v).trim().toLowerCase());
      if (target === 'mongodb' || target === 'postgres') return b;
      return b ? 1 : 0;
    }
    case 'smallint':
    case 'integer':
    case 'bigint': {
      if (typeof v === 'boolean') return v ? 1 : 0;
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      if (Number.isSafeInteger(n)) return n;
      return target === 'mongodb' || target === 'sqlite' ? n : String(v);
    }
    case 'decimal':
    case 'float':
    case 'double': {
      if (typeof v === 'number') return v;
      if (typeof v === 'object' && v._bsontype === 'Decimal128') v = v.toString();
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      // keep exactness for decimal strings on SQL targets; mongo/sqlite store numbers
      if (base === 'decimal' && (target === 'mysql' || target === 'postgres')) return String(v);
      return n;
    }
    case 'date':
    case 'datetime':
    case 'time': {
      let d = v;
      if (!(d instanceof Date)) {
        if (typeof d === 'number') d = new Date(d);
        else if (typeof d === 'string') {
          if (target === 'mongodb') {
            const parsed = new Date(d);
            return Number.isNaN(parsed.getTime()) ? d : parsed;
          }
          let s = d.trim();
          if (base === 'time') return s;
          s = s.replace('T', ' ').replace(/(Z|[+-]\d{2}:?\d{2})$/, '').trim();
          if (base === 'date') return s.slice(0, 10);
          return s;
        } else return String(d);
      }
      if (Number.isNaN(d.getTime())) return null;
      if (target === 'mongodb') return d;
      if (base === 'date') return formatDate(d);
      if (base === 'time') return formatTime(d);
      return formatDateTime(d);
    }
    case 'json': {
      if (target === 'mongodb') {
        if (typeof v === 'string') {
          try { return JSON.parse(v); } catch { return v; }
        }
        return v;
      }
      if (typeof v === 'string') {
        try { JSON.parse(v); return v; } catch { return JSON.stringify(v); }
      }
      return jsonSafe(v);
    }
    case 'binary':
      return toBuffer(v);
    case 'uuid':
    case 'char':
    case 'varchar':
    case 'text':
    default:
      if (Buffer.isBuffer(v) || v instanceof Uint8Array) return Buffer.from(v).toString('utf8');
      if (v instanceof Date) return target === 'mongodb' ? v : v.toISOString();
      if (typeof v === 'object') return jsonSafe(v);
      return typeof v === 'string' ? v : String(v);
  }
}
