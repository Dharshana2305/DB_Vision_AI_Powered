/**
 * Splits a SQL script into individual statements safely without breaking on semicolons
 * inside string literals ('...', "...", `...`).
 */
export function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inBacktick = false;

  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    const prevChar = i > 0 ? sql[i - 1] : '';

    if (char === "'" && !inDoubleQuote && !inBacktick) {
      if (!inSingleQuote) {
        inSingleQuote = true;
      } else if (sql[i + 1] === "'") {
        current += "''";
        i++;
        continue;
      } else if (prevChar !== '\\') {
        inSingleQuote = false;
      }
    } else if (char === '"' && !inSingleQuote && !inBacktick) {
      if (!inDoubleQuote) inDoubleQuote = true;
      else if (prevChar !== '\\') inDoubleQuote = false;
    } else if (char === '`' && !inSingleQuote && !inDoubleQuote) {
      if (!inBacktick) inBacktick = true;
      else if (prevChar !== '\\') inBacktick = false;
    } else if (char === ';' && !inSingleQuote && !inDoubleQuote && !inBacktick) {
      const trimmed = current.trim();
      if (trimmed.length > 0 && !trimmed.startsWith('--')) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }
    current += char;
  }
  const trimmed = current.trim();
  if (trimmed.length > 0 && !trimmed.startsWith('--')) {
    statements.push(trimmed);
  }
  return statements;
}
