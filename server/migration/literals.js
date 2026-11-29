/** SQL literal formatting for generated .sql dump scripts. */

export function sqlLiteral(v, dialect) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return dialect === 'postgres' ? (v ? 'TRUE' : 'FALSE') : v ? '1' : '0';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (Buffer.isBuffer(v)) {
    const hex = v.toString('hex');
    return dialect === 'postgres' ? `'\\x${hex}'` : `X'${hex}'`;
  }
  let s = String(v);
  if (dialect === 'postgres') s = s.replace(/\0/g, '');
  if (dialect === 'mysql') {
    s = s.replace(/\\/g, '\\\\').replace(/\0/g, '\\0');
  }
  return `'${s.replace(/'/g, "''")}'`;
}

/** Minimal MongoDB Extended JSON (relaxed) for the JSON export. */
export function toExtendedJson(value) {
  return JSON.stringify(value, function replacer(key, v) {
    const raw = this[key];
    if (raw instanceof Date) return { $date: raw.toISOString() };
    if (Buffer.isBuffer(raw)) return { $binary: { base64: raw.toString('base64'), subType: '00' } };
    if (typeof raw === 'bigint') return raw.toString();
    return v;
  }, 2);
}
