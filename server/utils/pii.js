/**
 * Sensitive-attribute heuristics shared by schema extraction and the data profiler.
 * Works from the column name alone (so flags show without profiling) and is refined by sample values.
 */
export function detectPii(columnName, sampleValues = []) {
  const lower = String(columnName || '').toLowerCase();
  const sampleStr = (sampleValues || []).map(v => String(v)).join(' ');

  if (lower === '_id' || lower === 'id') return undefined;

  if (lower.includes('email') || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(sampleStr)) {
    return { type: 'EMAIL', confidence: lower.includes('email') ? 96 : 85, maskedSample: '[REDACTED_EMAIL]' };
  }
  if (/\bssn\b|social_?sec|\bsocial\b|aadhaar|aadhar|\bnational_?id\b|passport|\bpan_?(no|number|card)\b/.test(lower) || /\b\d{3}-\d{2}-\d{4}\b/.test(sampleStr)) {
    return { type: 'SSN', confidence: 98, maskedSample: '***-**-****' };
  }
  if (/card|cvv|cvc|\bcc_|iban|account_?(no|number)|bank/.test(lower) || /\b(?:\d{4}[ -]?){3}\d{4}\b/.test(sampleStr)) {
    return { type: 'FINANCIAL', confidence: 95, maskedSample: '****-****-****-****' };
  }
  if (/pass(word|wd)?\b|^pwd$|_pwd|secret|token|api_?key|hash|salt/.test(lower)) {
    return { type: 'PASSWORD', confidence: 99, maskedSample: '••••••••' };
  }
  if (/phone|mobile|\bcell\b|contact_?no|telephone|\btel\b/.test(lower)) {
    return { type: 'PHONE', confidence: 92, maskedSample: '+1 (***) ***-****' };
  }
  if (/address|street|postal|zip|pincode|city/.test(lower)) {
    return { type: 'ADDRESS', confidence: 88, maskedSample: '[REDACTED_ADDRESS]' };
  }
  if (/first_?name|last_?name|^name$|full_?name|surname|\bdob\b|birth/.test(lower)) {
    return { type: lower.includes('birth') || lower === 'dob' ? 'DOB' : 'NAME', confidence: 85, maskedSample: '[REDACTED]' };
  }
  return undefined;
}

/** Adds name-based flags to every column that is not flagged yet. */
export function applyNameBasedPii(schema) {
  for (const table of schema?.tables || []) {
    for (const col of table.columns || []) {
      if (!col.piiFlag) {
        const flag = detectPii(col.name, col.sampleValues || []);
        if (flag) col.piiFlag = flag;
      }
    }
  }
  return schema;
}
