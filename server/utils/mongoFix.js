/**
 * Translates the SQL-flavoured remediation statements produced by the analyzers into
 * MongoDB operations that MongoDBAdapter.executeModification() can run.
 *
 * Supported: CREATE [UNIQUE] INDEX, DROP INDEX, ALTER TABLE ADD/DROP COLUMN, CREATE TABLE.
 * Anything else (views, UPDATE on SQL data, SELECT diagnostics) is advisory for MongoDB.
 */

const clean = v => String(v || '').replace(/["`'\[\]]/g, '').trim();

function splitStatements(sql) {
  return String(sql || '')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('--'))
    .join('\n')
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);
}

export function translateSqlToMongo(sql, defaultCollection = '') {
  const ops = [];
  let untranslatable = 0;

  for (const st of splitStatements(sql)) {
    let m;

    if ((m = st.match(/^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)\s+ON\s+([^\s(]+)\s*\(([^)]+)\)/i))) {
      const keys = {};
      m[4].split(',').forEach(part => {
        const [col, dir] = part.trim().split(/\s+/);
        if (col) keys[clean(col)] = /^desc$/i.test(dir || '') ? -1 : 1;
      });
      ops.push({
        collection: clean(m[3]),
        createIndex: keys,
        options: { name: clean(m[2]), ...(m[1] ? { unique: true } : {}) }
      });
      continue;
    }

    if ((m = st.match(/^DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?([^\s]+)(?:\s+ON\s+([^\s;]+))?/i))) {
      const collection = clean(m[2]) || defaultCollection;
      if (collection) {
        ops.push({ collection, dropIndex: clean(m[1]), ignoreMissing: true });
      } else {
        untranslatable++;
      }
      continue;
    }

    if ((m = st.match(/^ALTER\s+TABLE\s+([^\s]+)\s+ADD\s+COLUMN\s+([^\s]+)/i))) {
      const field = clean(m[2]);
      ops.push({
        collection: clean(m[1]),
        filter: { [field]: { $exists: false } },
        update: { $set: { [field]: null } }
      });
      continue;
    }

    if ((m = st.match(/^ALTER\s+TABLE\s+([^\s]+)\s+DROP\s+COLUMN\s+([^\s;]+)/i))) {
      ops.push({ collection: clean(m[1]), filter: {}, update: { $unset: { [clean(m[2])]: '' } } });
      continue;
    }

    if ((m = st.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/i))) {
      ops.push({ collection: clean(m[1]), createCollection: true });
      continue;
    }

    if ((m = st.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([^\s;]+)/i))) {
      // Only collections created by DB Vision itself are ever rolled back this way
      ops.push({ collection: clean(m[1]), dropCollection: true });
      continue;
    }

    untranslatable++;
  }

  return { ops, untranslatable };
}

/** Returns a JSON string for the adapter, or '' when nothing can be executed on MongoDB. */
export function toMongoExecutable(sql, defaultCollection = '') {
  const { ops, untranslatable } = translateSqlToMongo(sql, defaultCollection);
  if (ops.length === 0 || untranslatable > 0) return '';
  return JSON.stringify(ops);
}
