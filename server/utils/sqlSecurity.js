const DESTRUCTIVE_KEYWORDS = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'TRUNCATE',
  'CREATE',
  'REPLACE',
  'GRANT',
  'REVOKE',
  'ATTACH',
  'DETACH',
  'PRAGMA',
  'EXEC',
  'EXECUTE',
  'VACUUM',
  'REINDEX',
  'MERGE',
  'UPSERT',
  'CALL',
  'LOAD_FILE',
  'INTO OUTFILE',
  'INTO DUMPFILE',
  'COPY',
  'LOCK',
  'UNLOCK',
  'SHUTDOWN'
];

/**
 * Strips comments from SQL while respecting single-quoted and double-quoted string literals.
 */
function stripCommentsAndLiterals(sql) {
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  const chars = [];
  const len = sql.length;

  for (let i = 0; i < len; i++) {
    const c = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    if (inLineComment) {
      if (c === '\n' || c === '\r') {
        inLineComment = false;
        chars.push(' ');
      }
      continue;
    }

    if (inBlockComment) {
      if (c === '*' && next === '/') {
        inBlockComment = false;
        i++; // skip /
        chars.push(' ');
      }
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote && !inBacktick) {
      if (c === '-' && next === '-') {
        inLineComment = true;
        i++;
        continue;
      }
      if (c === '/' && next === '*') {
        inBlockComment = true;
        i++;
        continue;
      }
      if (c === ';') {
        chars.push(';');
        continue;
      }
    }

    if (c === "'" && !inDoubleQuote && !inBacktick) {
      inSingleQuote = !inSingleQuote;
      chars.push(' ');
      continue;
    }
    if (c === '"' && !inSingleQuote && !inBacktick) {
      inDoubleQuote = !inDoubleQuote;
      chars.push(' ');
      continue;
    }
    if (c === '`' && !inSingleQuote && !inDoubleQuote) {
      inBacktick = !inBacktick;
      chars.push(' ');
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote && !inBacktick) {
      chars.push(c);
    } else {
      chars.push(' ');
    }
  }

  const statements = chars
    .join('')
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);

  return {
    sanitizedSql: chars.join(''),
    hasMultipleStatements: statements.length > 1
  };
}

/**
 * Validates a SQL query for strictly safe read-only execution.
 * Enforces single-statement SELECT / WITH clauses and blocks any destructive keywords.
 */
export function validateReadOnlySQL(sql) {
  if (!sql || typeof sql !== 'string') {
    return { isSafe: false, isReadOnly: false, reason: 'Empty or invalid query input.' };
  }

  const { sanitizedSql, hasMultipleStatements } = stripCommentsAndLiterals(sql);

  if (hasMultipleStatements) {
    return {
      isSafe: false,
      isReadOnly: false,
      reason: 'Multiple SQL statements in a single execution are prohibited for security.'
    };
  }

  const trimmed = sanitizedSql.trim();
  if (!trimmed) {
    return { isSafe: false, isReadOnly: false, reason: 'Query contains no executable SQL statements.' };
  }

  const upperQuery = trimmed.toUpperCase();

  const isAllowedStart = upperQuery.startsWith('SELECT') ||
                         upperQuery.startsWith('WITH') ||
                         upperQuery.startsWith('EXPLAIN');

  if (!isAllowedStart) {
    return {
      isSafe: false,
      isReadOnly: false,
      reason: 'Only read-only SELECT queries (including WITH CTE clauses and EXPLAIN plans) are permitted.'
    };
  }

  for (const keyword of DESTRUCTIVE_KEYWORDS) {
    const regex = new RegExp(`\\b${keyword}\\b`, 'i');
    if (regex.test(upperQuery)) {
      return {
        isSafe: false,
        isReadOnly: false,
        reason: `Query contains prohibited modification command '${keyword}'.`,
        detectedCommand: keyword
      };
    }
  }

  if (/\bSELECT\b[\s\S]+\bINTO\b/i.test(upperQuery)) {
    return {
      isSafe: false,
      isReadOnly: false,
      reason: 'SELECT ... INTO statements that write data or export files are prohibited in read-only mode.',
      detectedCommand: 'INTO'
    };
  }

  return {
    isSafe: true,
    isReadOnly: true
  };
}
