import fs from 'fs';
import path from 'path';

const ENV_PATH = path.join(process.cwd(), '.env');
const EXAMPLE_PATH = path.join(process.cwd(), '.env.example');

function formatValue(value) {
  const v = String(value ?? '');
  // Quote only when needed (spaces, #, quotes) so values like llama3.2:3b stay readable
  return /[\s#"'`]/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v;
}

/**
 * Persists key/value pairs into the project's .env file (creating it from .env.example when
 * missing), keeps every other line untouched and updates process.env immediately so the
 * running server uses the new values without a restart.
 */
export function updateEnvFile(updates) {
  const entries = Object.entries(updates).filter(([, v]) => v !== undefined && v !== null);
  if (entries.length === 0) return { updated: [], path: ENV_PATH };

  let content = '';
  if (fs.existsSync(ENV_PATH)) {
    content = fs.readFileSync(ENV_PATH, 'utf-8');
  } else if (fs.existsSync(EXAMPLE_PATH)) {
    content = fs.readFileSync(EXAMPLE_PATH, 'utf-8');
  }

  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.length ? content.split(/\r?\n/) : [];
  const updated = [];

  for (const [key, value] of entries) {
    const line = `${key}=${formatValue(value)}`;
    const pattern = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
    const idx = lines.findIndex(l => pattern.test(l));
    if (idx >= 0) {
      if (lines[idx] !== line) lines[idx] = line;
    } else {
      // Drop a trailing blank line before appending, then restore it
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      lines.push(line);
    }
    process.env[key] = String(value);
    updated.push(key);
  }

  if (lines[lines.length - 1] !== '') lines.push('');
  fs.writeFileSync(ENV_PATH, lines.join(eol), 'utf-8');
  return { updated, path: ENV_PATH };
}
