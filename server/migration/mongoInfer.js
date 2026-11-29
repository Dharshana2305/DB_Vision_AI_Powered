/**
 * MongoDB -> relational schema inference.
 * Scans documents of one collection and produces a table description whose columns
 * carry a canonical type (see typeMap.js).
 */

export function sanitizeFieldName(name) {
  let s = String(name).replace(/[^A-Za-z0-9_]/g, '_');
  if (s === '') s = 'field';
  if (/^\d/.test(s)) s = `f_${s}`;
  return s;
}

/** Top-level BSON wrappers -> plain JS values where it is lossless. */
export function unwrapBson(v) {
  if (v && typeof v === 'object') {
    const t = v._bsontype;
    if (t === 'Long') return v.toString();
    if (t === 'Int32' || t === 'Double') return v.valueOf();
  }
  return v;
}

function classify(v) {
  v = unwrapBson(v);
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) return 'double';
    return Math.abs(v) > 2147483647 ? 'long' : 'int';
  }
  if (typeof v === 'bigint') return 'long';
  if (typeof v === 'string') return 'string';
  if (v instanceof Date) return 'date';
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return 'binary';
  if (typeof v === 'object') {
    const t = v._bsontype;
    if (t === 'ObjectId') return 'oid';
    if (t === 'Decimal128') return 'decimal';
    if (t === 'Binary') return 'binary';
    if (t === 'Long') return 'long';
    return 'json';
  }
  return 'string';
}

export class CollectionInferer {
  constructor() {
    this.docs = 0;
    this.fields = new Map(); // key -> { kinds:Set, present:number, maxLen:number, hasNull:boolean }
  }

  add(doc) {
    this.docs++;
    for (const [key, raw] of Object.entries(doc)) {
      let f = this.fields.get(key);
      if (!f) {
        f = { kinds: new Set(), present: 0, maxLen: 0, hasNull: false };
        this.fields.set(key, f);
      }
      const kind = classify(raw);
      f.present++;
      if (kind === 'null') f.hasNull = true;
      else f.kinds.add(kind);
      if (kind === 'string') f.maxLen = Math.max(f.maxLen, raw.length);
    }
  }

  /** @returns {{ columns: object[], warnings: string[] }} */
  finish(collectionName) {
    const used = new Set();
    const warnings = [];
    const columns = [];

    for (const [key, f] of this.fields) {
      let name = sanitizeFieldName(key);
      let base = name;
      let n = 2;
      while (used.has(name.toLowerCase())) name = `${base}_${n++}`;
      used.add(name.toLowerCase());
      if (name !== key) warnings.push(`${collectionName}.${key}: column renamed to "${name}".`);

      const kinds = [...f.kinds];
      const has = k => f.kinds.has(k);
      const only = (...ks) => kinds.every(k => ks.includes(k));
      let canon;

      if (kinds.length === 0) canon = { base: 'text', note: 'always null; stored as TEXT' };
      else if (has('json')) canon = { base: 'json' };
      else if (only('int')) canon = { base: 'integer' };
      else if (only('int', 'long')) canon = { base: 'bigint' };
      else if (only('int', 'long', 'double')) canon = { base: 'double' };
      else if (only('bool')) canon = { base: 'boolean' };
      else if (only('date')) canon = { base: 'datetime' };
      else if (only('oid')) canon = { base: 'char', length: 24 };
      else if (only('binary')) canon = { base: 'binary' };
      else if (only('decimal')) canon = { base: 'decimal', precision: 38, scale: 10 };
      else if (only('string')) {
        canon = f.maxLen <= 255 ? { base: 'varchar', length: 255 } : f.maxLen <= 4000 ? { base: 'varchar', length: 4000 } : { base: 'text' };
      } else if (only('string', 'oid')) canon = { base: 'varchar', length: 255 };
      else {
        canon = { base: 'text', note: `mixed types (${kinds.join(', ')}); values stored as text` };
      }
      if (has('json') && kinds.length > 1) {
        warnings.push(`${collectionName}.${key}: mixed scalar/object values; stored as JSON.`);
      } else if (has('json')) {
        warnings.push(`${collectionName}.${key}: nested object/array stored in a JSON column.`);
      }
      if (canon.note) warnings.push(`${collectionName}.${key}: ${canon.note}.`);

      columns.push({
        name,
        sourceName: key,
        canon,
        nullable: key !== '_id' && (f.present < this.docs || f.hasNull)
      });
    }

    // _id first
    columns.sort((a, b) => (a.sourceName === '_id' ? -1 : b.sourceName === '_id' ? 1 : 0));
    return { columns, warnings };
  }
}
