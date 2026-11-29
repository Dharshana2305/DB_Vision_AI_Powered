/**
 * Source readers. A reader wraps an already-connected DB Vision adapter (duck-typed, so this
 * module has no driver imports) and exposes:
 *   describe()  -> normalised source schema (see plan.js)
 *   rows(table) -> async generator yielding batches (arrays) of row objects keyed by source column name
 */
import { normalizeEngine } from './typeMap.js';
import { CollectionInferer, unwrapBson } from './mongoInfer.js';

const qd = n => `"${String(n).replace(/"/g, '""')}"`;
const qm = n => `\`${String(n).replace(/`/g, '``')}\``;

function baseTables(schema, engine) {
  return schema.tables.map(t => ({
    name: t.name,
    rowCount: t.rowCount || 0,
    columns: t.columns.map(c => ({
      name: c.name,
      rawType: c.dataType,
      nullable: c.isNullable !== false,
      default: c.defaultValue ?? undefined,
      autoIncrement: false,
      meta: {}
    })),
    primaryKey: t.primaryKey || [],
    foreignKeys: (t.foreignKeys || []).map(f => ({
      columnName: f.columnName,
      referencedTable: f.referencedTable,
      referencedColumn: f.referencedColumn,
      onDelete: f.onDelete,
      onUpdate: f.onUpdate
    })),
    indexes: t.indexes || []
  }));
}

/* ---------------------------------------------------------------- SQLite */

function sqliteReader(adapter) {
  const db = () => {
    if (!adapter.db) throw new Error('SQLite database is not open.');
    return adapter.db;
  };
  return {
    engine: 'sqlite',
    async describe() {
      const schema = await adapter.extractSchema();
      const tables = baseTables(schema, 'sqlite');
      for (const t of tables) {
        // SQLite INTEGER is 64-bit: only promote to BIGINT if the data really needs it.
        for (const c of t.columns) {
          if (/int/i.test(c.rawType)) {
            try {
              const r = db().exec(`SELECT MIN(${qd(c.name)}), MAX(${qd(c.name)}) FROM ${qd(t.name)}`);
              const [mn, mx] = r[0]?.values[0] || [];
              if (Math.abs(Number(mn) || 0) > 2147483647 || Math.abs(Number(mx) || 0) > 2147483647) c.meta.needsBigint = true;
            } catch { /* ignore */ }
          }
        }
        // INTEGER PRIMARY KEY is a rowid alias (auto-assigned)
        if (t.primaryKey.length === 1) {
          const pk = t.columns.find(c => c.name === t.primaryKey[0]);
          if (pk && /^integer$/i.test(pk.rawType)) pk.autoIncrement = true;
        }
      }
      return { engine: 'sqlite', databaseName: schema.databaseName, tables, warnings: [] };
    },
    async *rows(table, { batchSize = 1000 } = {}) {
      const stmt = db().prepare(`SELECT * FROM ${qd(table.name)}`);
      try {
        let batch = [];
        while (stmt.step()) {
          batch.push(stmt.getAsObject());
          if (batch.length >= batchSize) {
            yield batch;
            batch = [];
          }
        }
        if (batch.length) yield batch;
      } finally {
        stmt.free();
      }
    }
  };
}

/* ---------------------------------------------------------------- MySQL */

function mysqlReader(adapter) {
  const conn = () => {
    if (!adapter.connection) throw new Error('MySQL connection is not open.');
    return adapter.connection;
  };
  return {
    engine: 'mysql',
    async describe() {
      const schema = await adapter.extractSchema();
      const tables = baseTables(schema, 'mysql');
      const [[dbRow]] = await conn().query('SELECT DATABASE() AS db');
      const dbName = dbRow.db;

      const [cols] = await conn().query(
        `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col, COLUMN_TYPE AS fullType, EXTRA AS extra,
                CHARACTER_MAXIMUM_LENGTH AS len, NUMERIC_PRECISION AS prec, NUMERIC_SCALE AS scale
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?`,
        [dbName]
      );
      const colInfo = new Map(cols.map(r => [`${r.tbl}\u0000${r.col}`, r]));

      const [fks] = await conn().query(
        `SELECT k.TABLE_NAME AS tbl, k.COLUMN_NAME AS col, r.UPDATE_RULE AS upd, r.DELETE_RULE AS del
         FROM information_schema.KEY_COLUMN_USAGE k
         JOIN information_schema.REFERENTIAL_CONSTRAINTS r
           ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
         WHERE k.TABLE_SCHEMA = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL`,
        [dbName]
      );

      for (const t of tables) {
        for (const c of t.columns) {
          const i = colInfo.get(`${t.name}\u0000${c.name}`);
          if (!i) continue;
          c.meta = { fullType: i.fullType, length: i.len ?? undefined, precision: i.prec ?? undefined, scale: i.scale ?? undefined };
          c.autoIncrement = /auto_increment/i.test(i.extra || '');
        }
        for (const fk of t.foreignKeys) {
          const r = fks.find(x => x.tbl === t.name && x.col === fk.columnName);
          if (r) {
            fk.onUpdate = r.upd;
            fk.onDelete = r.del;
          }
        }
      }
      return { engine: 'mysql', databaseName: dbName, tables, warnings: [] };
    },
    async *rows(table, { batchSize = 1000 } = {}) {
      const pk = table.primaryKey || [];
      if (!pk.length) {
        const [all] = await conn().query(`SELECT * FROM ${qm(table.name)}`);
        for (let i = 0; i < all.length; i += batchSize) yield all.slice(i, i + batchSize);
        return;
      }
      const order = pk.map(qm).join(', ');
      for (let offset = 0; ; offset += batchSize) {
        const [rows] = await conn().query(`SELECT * FROM ${qm(table.name)} ORDER BY ${order} LIMIT ? OFFSET ?`, [batchSize, offset]);
        if (!rows.length) return;
        yield rows;
        if (rows.length < batchSize) return;
      }
    }
  };
}

/* ---------------------------------------------------------------- PostgreSQL */

function postgresReader(adapter) {
  const client = () => {
    if (!adapter.client) throw new Error('PostgreSQL connection is not open.');
    return adapter.client;
  };
  return {
    engine: 'postgres',
    async describe() {
      const schema = await adapter.extractSchema();
      const tables = baseTables(schema, 'postgres');
      const res = await client().query(
        `SELECT table_name AS tbl, column_name AS col, udt_name AS udt, character_maximum_length AS len,
                numeric_precision AS prec, numeric_scale AS scale, is_identity AS ident, column_default AS def
         FROM information_schema.columns WHERE table_schema = 'public'`
      );
      const info = new Map(res.rows.map(r => [`${r.tbl}\u0000${r.col}`, r]));
      for (const t of tables) {
        for (const c of t.columns) {
          const i = info.get(`${t.name}\u0000${c.name}`);
          if (!i) continue;
          if (c.rawType === 'USER-DEFINED' && i.udt === 'citext') c.rawType = 'CITEXT';
          c.meta = { length: i.len ?? undefined, precision: /NUMERIC|DECIMAL/.test(c.rawType) ? i.prec ?? undefined : undefined, scale: i.scale ?? undefined };
          c.autoIncrement = i.ident === 'YES' || /^nextval\(/i.test(i.def || '');
        }
      }
      return { engine: 'postgres', databaseName: schema.databaseName, tables, warnings: [] };
    },
    async *rows(table, { batchSize = 1000 } = {}) {
      const pk = table.primaryKey || [];
      const from = `${qd('public')}.${qd(table.name)}`;
      if (!pk.length) {
        const r = await client().query(`SELECT * FROM ${from}`);
        for (let i = 0; i < r.rows.length; i += batchSize) yield r.rows.slice(i, i + batchSize);
        return;
      }
      const order = pk.map(qd).join(', ');
      for (let offset = 0; ; offset += batchSize) {
        const r = await client().query(`SELECT * FROM ${from} ORDER BY ${order} LIMIT $1 OFFSET $2`, [batchSize, offset]);
        if (!r.rows.length) return;
        yield r.rows;
        if (r.rows.length < batchSize) return;
      }
    }
  };
}

/* ---------------------------------------------------------------- MongoDB */

function mongoReader(adapter) {
  const db = () => {
    if (!adapter.client) throw new Error('MongoDB connection is not open.');
    return adapter.client.db(adapter.getDbName('test'));
  };
  return {
    engine: 'mongodb',
    async describe({ scanLimit = 50000 } = {}) {
      const warnings = [];
      const tables = [];
      const cols = await db().listCollections().toArray();
      for (const info of cols) {
        if (info.name.startsWith('system.') || info.type === 'view') continue;
        const coll = db().collection(info.name);
        const inferer = new CollectionInferer();
        const total = await coll.countDocuments();
        const cursor = coll.find({}).limit(scanLimit);
        for await (const doc of cursor) inferer.add(doc);
        if (total > scanLimit) {
          warnings.push(`${info.name}: schema inferred from the first ${scanLimit} of ${total} documents; fields only present later are not migrated.`);
        }
        const { columns, warnings: w } = inferer.finish(info.name);
        warnings.push(...w);

        const byKey = new Map(columns.map(c => [c.sourceName, c]));
        const indexes = [];
        try {
          for (const idx of await coll.listIndexes().toArray()) {
            if (idx.name === '_id_') continue;
            const keys = Object.entries(idx.key);
            const plain = keys.every(([, d]) => d === 1 || d === -1);
            const cs = keys.map(([k]) => byKey.get(k));
            if (!plain || cs.some(c => !c || c.canon.base === 'json' || c.canon.base === 'binary')) {
              warnings.push(`${info.name}: index "${idx.name}" is not a plain scalar index and was skipped.`);
              continue;
            }
            indexes.push({ name: idx.name, columns: cs.map(c => c.name), isUnique: Boolean(idx.unique), isPrimary: false });
          }
        } catch { /* restricted users */ }

        tables.push({
          name: info.name,
          rowCount: total,
          columns: columns.map(c => ({ ...c, rawType: c.canon.base })),
          primaryKey: byKey.has('_id') ? ['_id'] : [],
          foreignKeys: [],
          indexes,
          // lookups from sanitized name back to document key
          _keyMap: Object.fromEntries(columns.map(c => [c.name, c.sourceName]))
        });
      }
      return { engine: 'mongodb', databaseName: adapter.getDbName('test'), tables, warnings };
    },
    async *rows(table, { batchSize = 1000 } = {}) {
      const cursor = db().collection(table.name).find({}, { batchSize });
      let batch = [];
      for await (const doc of cursor) {
        const row = {};
        for (const [k, v] of Object.entries(doc)) row[k] = unwrapBson(v);
        batch.push(row);
        if (batch.length >= batchSize) {
          yield batch;
          batch = [];
        }
      }
      if (batch.length) yield batch;
    }
  };
}

export function createReader(adapter) {
  const engine = normalizeEngine(adapter?.type);
  switch (engine) {
    case 'sqlite': return sqliteReader(adapter);
    case 'mysql': return mysqlReader(adapter);
    case 'postgres': return postgresReader(adapter);
    case 'mongodb': return mongoReader(adapter);
    default: throw new Error(`Unsupported source database type: ${adapter?.type}`);
  }
}
