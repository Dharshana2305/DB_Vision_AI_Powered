/**
 * Migration planning: turns a normalised source schema into a target-specific plan,
 * and renders SQL DDL for MySQL / PostgreSQL / SQLite.
 *
 * Source schema shape (produced by readers.js):
 *   { engine, databaseName, tables: [{
 *       name, rowCount,
 *       columns: [{ name, rawType, canon?, meta?, nullable, default?, autoIncrement? }],
 *       primaryKey: string[],
 *       foreignKeys: [{ columnName, referencedTable, referencedColumn, onDelete?, onUpdate? }],
 *       indexes: [{ name, columns, isUnique, isPrimary }]
 *   }], warnings: string[] }
 */
import { toCanonical, renderType, normalizeDefault, isIntegerBase } from './typeMap.js';

const MAX_IDENT = { mysql: 64, postgres: 63, sqlite: 1024, mongodb: 255 };

function shortHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(36).slice(0, 4);
}

export function fitIdent(name, target) {
  const max = MAX_IDENT[target] || 63;
  if (name.length <= max) return name;
  return `${name.slice(0, max - 5)}_${shortHash(name)}`;
}

export function quoteIdent(name, dialect) {
  return dialect === 'mysql'
    ? `\`${String(name).replace(/`/g, '``')}\``
    : `"${String(name).replace(/"/g, '""')}"`;
}

const FK_ACTIONS = new Set(['CASCADE', 'SET NULL', 'SET DEFAULT', 'RESTRICT', 'NO ACTION']);
const fkAction = a => {
  const v = String(a || '').toUpperCase().trim();
  return FK_ACTIONS.has(v) && v !== 'NO ACTION' ? v : null;
};

/** Dependency order: parents before children (cycles are appended at the end). */
export function sortTablesByDependency(tables) {
  const byName = new Map(tables.map(t => [t.name, t]));
  const state = new Map();
  const out = [];
  const visit = t => {
    if (state.get(t.name)) return;
    state.set(t.name, 1);
    for (const fk of t.foreignKeys || []) {
      const parent = byName.get(fk.referencedTable);
      if (parent && parent !== t) visit(parent);
    }
    out.push(t);
  };
  tables.forEach(visit);
  return out;
}

/* ------------------------------------------------------------------ SQL plan */

/**
 * @param {object} source  normalised source schema
 * @param {'mysql'|'postgres'|'sqlite'} target
 */
export function buildSqlPlan(source, target) {
  const warnings = [...(source.warnings || [])];
  const tableNames = new Map(); // sourceName -> final name
  const usedTables = new Set();

  const tables = source.tables.map(t => {
    let name = fitIdent(t.name, target);
    if (name !== t.name) warnings.push(`Table "${t.name}" renamed to "${name}" (identifier length limit).`);
    while (usedTables.has(name.toLowerCase())) name += '_2';
    usedTables.add(name.toLowerCase());
    tableNames.set(t.name, name);
    return { src: t, name };
  });

  const planned = tables.map(({ src, name }) => {
    const usedCols = new Set();
    const colMap = new Map();
    const columns = src.columns.map(c => {
      let cname = fitIdent(c.name, target);
      while (usedCols.has(cname.toLowerCase())) cname += '_2';
      usedCols.add(cname.toLowerCase());
      colMap.set(c.name, cname);

      const canon = c.canon || toCanonical(c.rawType, source.engine, c.meta || {});
      if (canon.note) warnings.push(`${src.name}.${c.name}: ${canon.note}.`);
      return {
        name: cname,
        sourceName: c.sourceName ?? c.name,
        canon,
        nullable: c.nullable !== false,
        rawDefault: c.default,
        autoIncrement: Boolean(c.autoIncrement)
      };
    });

    const primaryKey = (src.primaryKey || []).map(p => colMap.get(p)).filter(Boolean);
    return { src, name, columns, colMap, primaryKey };
  });

  const byName = new Map(planned.map(p => [p.name, p]));

  for (const p of planned) {
    // --- foreign keys
    p.foreignKeys = [];
    for (const fk of p.src.foreignKeys || []) {
      const parent = byName.get(tableNames.get(fk.referencedTable));
      const col = p.colMap.get(fk.columnName);
      if (!parent || !col) {
        warnings.push(`Foreign key ${p.src.name}.${fk.columnName} -> ${fk.referencedTable} skipped (table or column not found).`);
        continue;
      }
      let refCol = parent.colMap.get(fk.referencedColumn);
      if (!refCol && parent.primaryKey.length === 1) refCol = parent.primaryKey[0];
      if (!refCol) {
        warnings.push(`Foreign key ${p.src.name}.${fk.columnName} -> ${fk.referencedTable} skipped (referenced column not found).`);
        continue;
      }
      const refIsKey =
        (parent.primaryKey.length === 1 && parent.primaryKey[0] === refCol) ||
        (parent.src.indexes || []).some(
          i => i.isUnique && i.columns.length === 1 && parent.colMap.get(i.columns[0]) === refCol
        );
      if (!refIsKey) {
        warnings.push(`Foreign key ${p.src.name}.${fk.columnName} -> ${fk.referencedTable}.${fk.referencedColumn} skipped (referenced column is not unique).`);
        continue;
      }
      p.foreignKeys.push({
        column: col,
        refTable: parent.name,
        refColumn: refCol,
        onDelete: fkAction(fk.onDelete),
        onUpdate: fkAction(fk.onUpdate)
      });
    }

    // --- indexes (primary keys are handled separately)
    const seen = new Set();
    p.indexes = [];
    for (const idx of p.src.indexes || []) {
      if (idx.isPrimary || /^sqlite_autoindex/i.test(idx.name)) continue;
      const cols = idx.columns.map(c => p.colMap.get(c));
      if (cols.some(c => !c) || cols.length === 0) {
        warnings.push(`Index "${idx.name}" on ${p.src.name} skipped (expression or unknown column).`);
        continue;
      }
      const sig = `${idx.isUnique ? 'u' : 'i'}:${cols.join(',')}`;
      if (seen.has(sig)) continue;
      if (idx.isUnique && cols.join(',') === p.primaryKey.join(',')) continue; // duplicates the PK
      seen.add(sig);
      p.indexes.push({ columns: cols, unique: Boolean(idx.isUnique) });
    }
  }

  // generated, schema-unique index / constraint names
  const usedNames = new Set();
  const unique = base => {
    let n = fitIdent(base, target);
    let i = 2;
    while (usedNames.has(n.toLowerCase())) n = fitIdent(`${base}_${i++}`, target);
    usedNames.add(n.toLowerCase());
    return n;
  };
  for (const p of planned) {
    p.indexes.forEach(i => { i.name = unique(`${i.unique ? 'uq' : 'idx'}_${p.name}_${i.columns.join('_')}`); });
    p.foreignKeys.forEach(f => { f.name = unique(`fk_${p.name}_${f.column}`); });
  }

  // columns that take part in keys (needed for MySQL text/blob handling)
  for (const p of planned) {
    const keyCols = new Set(p.primaryKey);
    p.indexes.forEach(i => i.columns.forEach(c => keyCols.add(c)));
    p.foreignKeys.forEach(f => keyCols.add(f.column));
    for (const q of planned) q.foreignKeys.forEach(f => { if (f.refTable === p.name) keyCols.add(f.refColumn); });
    p.keyCols = keyCols;
  }

  // auto-increment: a single integer primary-key column only
  for (const p of planned) {
    for (const c of p.columns) {
      c.autoIncrement = c.autoIncrement && p.primaryKey.length === 1 && p.primaryKey[0] === c.name && isIntegerBase(c.canon.base);
      if (p.primaryKey.includes(c.name)) c.nullable = false;
    }
  }

  // defaults
  for (const p of planned) {
    for (const c of p.columns) {
      const d = normalizeDefault(c.rawDefault, source.engine, c.canon);
      if (d.kind === 'dropped') {
        warnings.push(`${p.src.name}.${c.sourceName}: ${d.reason} is not portable and was not copied.`);
        c.default = { kind: 'none' };
      } else {
        c.default = d;
      }
      if (target === 'mysql' && d.kind === 'literal' && ['text', 'json', 'binary'].includes(c.canon.base) && !p.keyCols.has(c.name)) {
        warnings.push(`${p.src.name}.${c.sourceName}: MySQL does not allow a default on ${c.canon.base.toUpperCase()} columns; default dropped.`);
        c.default = { kind: 'none' };
      }
    }
  }

  const ordered = sortTablesByDependency(planned.map(p => ({ ...p, foreignKeys: p.foreignKeys.map(f => ({ ...f, referencedTable: f.refTable })) })));
  const order = ordered.map(t => t.name);

  return {
    kind: 'sql',
    target,
    sourceEngine: source.engine,
    tables: planned.map(p => ({
      name: p.name,
      sourceName: p.src.name,
      rowCount: p.src.rowCount || 0,
      columns: p.columns,
      primaryKey: p.primaryKey,
      foreignKeys: p.foreignKeys,
      indexes: p.indexes,
      keyCols: [...p.keyCols]
    })),
    order,
    warnings
  };
}

/* ------------------------------------------------------------------ SQL rendering */

function renderDefault(c, dialect) {
  const d = c.default;
  if (!d || d.kind === 'none') return '';
  if (d.kind === 'now') return dialect === 'mysql' ? ' DEFAULT CURRENT_TIMESTAMP(6)' : ' DEFAULT CURRENT_TIMESTAMP';
  const v = d.value;
  if (typeof v === 'boolean') return ` DEFAULT ${dialect === 'postgres' ? (v ? 'TRUE' : 'FALSE') : v ? 1 : 0}`;
  if (typeof v === 'number') return ` DEFAULT ${v}`;
  const str = String(v).replace(/'/g, "''").replace(dialect === 'mysql' ? /\\/g : /$^/, '\\\\');
  return ` DEFAULT '${str}'`;
}

function renderColumn(c, table, dialect, { inlineSqlitePk }) {
  const q = n => quoteIdent(n, dialect);
  const indexed = table.keyCols.includes(c.name);
  let type = renderType(c.canon, dialect, { indexed });

  if (inlineSqlitePk) return `${q(c.name)} INTEGER PRIMARY KEY`;

  if (c.autoIncrement) {
    if (dialect === 'postgres') type += ' GENERATED BY DEFAULT AS IDENTITY';
  }
  let sql = `${q(c.name)} ${type}`;
  if (c.autoIncrement && dialect === 'mysql') sql += ' AUTO_INCREMENT';
  sql += c.nullable ? '' : ' NOT NULL';
  sql += renderDefault(c, dialect);
  return sql;
}

/**
 * Render DDL for a plan.
 * @returns {{ pre:string[], tables:{name,drop,create}[], indexes:string[], foreignKeys:{sql:string}[], post:string[] }}
 */
export function renderSqlDdl(plan, dialect = plan.target) {
  const q = n => quoteIdent(n, dialect);
  const byName = new Map(plan.tables.map(t => [t.name, t]));
  const tables = [];
  const indexes = [];
  const foreignKeys = [];
  const post = [];

  for (const name of plan.order) {
    const t = byName.get(name);
    const lines = [];

    // SQLite: a single INTEGER primary key must be declared inline to alias the rowid
    const sqliteInlinePk =
      dialect === 'sqlite' &&
      t.primaryKey.length === 1 &&
      isIntegerBase(t.columns.find(c => c.name === t.primaryKey[0])?.canon.base);

    for (const c of t.columns) {
      lines.push('  ' + renderColumn(c, t, dialect, { inlineSqlitePk: sqliteInlinePk && c.name === t.primaryKey[0] }));
    }
    if (t.primaryKey.length && !sqliteInlinePk) {
      lines.push(`  PRIMARY KEY (${t.primaryKey.map(q).join(', ')})`);
    }
    if (dialect === 'sqlite') {
      for (const f of t.foreignKeys) {
        lines.push(
          `  FOREIGN KEY (${q(f.column)}) REFERENCES ${q(f.refTable)} (${q(f.refColumn)})` +
            (f.onDelete ? ` ON DELETE ${f.onDelete}` : '') +
            (f.onUpdate ? ` ON UPDATE ${f.onUpdate}` : '')
        );
      }
    }

    const suffix = dialect === 'mysql' ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
    tables.push({
      name,
      drop: `DROP TABLE IF EXISTS ${q(name)}${dialect === 'postgres' ? ' CASCADE' : ''};`,
      create: `CREATE TABLE ${q(name)} (\n${lines.join(',\n')}\n)${suffix};`
    });

    for (const i of t.indexes) {
      indexes.push(`CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${q(i.name)} ON ${q(name)} (${i.columns.map(q).join(', ')});`);
    }

    if (dialect !== 'sqlite') {
      for (const f of t.foreignKeys) {
        foreignKeys.push({
          table: name,
          constraint: f.name,
          sql:
            `ALTER TABLE ${q(name)} ADD CONSTRAINT ${q(f.name)} FOREIGN KEY (${q(f.column)}) ` +
            `REFERENCES ${q(f.refTable)} (${q(f.refColumn)})` +
            (f.onDelete ? ` ON DELETE ${f.onDelete}` : '') +
            (f.onUpdate ? ` ON UPDATE ${f.onUpdate}` : '') +
            ';'
        });
      }
    }

    // PostgreSQL: identity sequences must continue after the highest migrated id
    if (dialect === 'postgres') {
      const ai = t.columns.find(c => c.autoIncrement);
      if (ai) {
        post.push(
          `SELECT setval(pg_get_serial_sequence('${q(name).replace(/'/g, "''")}', '${ai.name.replace(/'/g, "''")}'), ` +
            `COALESCE((SELECT MAX(${q(ai.name)}) FROM ${q(name)}), 1), (SELECT MAX(${q(ai.name)}) FROM ${q(name)}) IS NOT NULL);`
        );
      }
    }
  }

  return { tables, indexes, foreignKeys, post };
}

/* ------------------------------------------------------------------ MongoDB plan */

/** Plan for SQL -> MongoDB: one collection per table. */
export function buildMongoPlan(source) {
  const warnings = [...(source.warnings || [])];
  const collections = source.tables.map(t => {
    const usedFields = new Set();
    const columns = t.columns.map(c => {
      let name = String(c.name).replace(/\./g, '_').replace(/^\$/, '_');
      while (usedFields.has(name)) name += '_2';
      usedFields.add(name);
      if (name !== c.name) warnings.push(`${t.name}.${c.name}: field renamed to "${name}" (MongoDB field-name rules).`);
      const canon = c.canon || toCanonical(c.rawType, source.engine, c.meta || {});
      if (canon.note) warnings.push(`${t.name}.${c.name}: ${canon.note}.`);
      return { name, sourceName: c.name, canon };
    });

    // A single-column primary key becomes the document _id
    const pk = t.primaryKey || [];
    const idColumn = pk.length === 1 ? columns.find(c => c.sourceName === pk[0]) : null;
    if (pk.length > 1) {
      warnings.push(`${t.name}: composite primary key (${pk.join(', ')}) kept as fields with a unique index; MongoDB generates _id.`);
    }

    const indexes = [];
    for (const idx of t.indexes || []) {
      if (idx.isPrimary || /^sqlite_autoindex/i.test(idx.name)) continue;
      const fields = idx.columns.map(n => (idColumn && idColumn.sourceName === n ? '_id' : columns.find(c => c.sourceName === n)?.name));
      if (fields.some(f => !f)) continue;
      if (fields.length === 1 && fields[0] === '_id') continue;
      indexes.push({ fields, unique: Boolean(idx.isUnique) });
    }
    if (pk.length > 1) {
      const fields = pk.map(n => columns.find(c => c.sourceName === n)?.name).filter(Boolean);
      indexes.unshift({ fields, unique: true });
    }

    return { name: t.name, rowCount: t.rowCount || 0, columns, idColumn, indexes };
  });

  const fkCount = source.tables.reduce((n, t) => n + (t.foreignKeys?.length || 0), 0);
  if (fkCount > 0) {
    warnings.push(`${fkCount} foreign key(s) are not enforced in MongoDB; the referencing fields are kept as plain values.`);
  }

  return { kind: 'mongo', target: 'mongodb', sourceEngine: source.engine, collections, order: collections.map(c => c.name), warnings };
}
