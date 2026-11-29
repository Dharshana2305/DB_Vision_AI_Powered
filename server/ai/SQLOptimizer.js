/**
 * Evidence-Based SQL Performance & Safety Advisor.
 * Analyzes query syntax, identifies bottlenecks, inspects existing schema indexes,
 * evaluates write overhead, and provides actionable recommendations.
 */

export class SQLOptimizer {
  static analyze(sql, schema) {
    const trimmed = (sql || '').trim();
    const upper = trimmed.toUpperCase();
    const issues = [];
    const indexRecommendations = [];

    // 1. Identify Database Engine
    const dbType = schema?.databaseType || 'generic';

    // 2. Check Read-Only vs Destructive
    const isDestructive =
      upper.startsWith('DROP ') ||
      upper.startsWith('DELETE ') ||
      upper.startsWith('TRUNCATE ') ||
      upper.startsWith('ALTER ') ||
      upper.startsWith('UPDATE ') ||
      upper.startsWith('INSERT ');
    const isReadOnly = !isDestructive;

    // 3. Security: SQL Injection / Unsafe concatenation pattern
    if (/(--|\/\*|\*\/|;|UNION\s+SELECT|OR\s+1\s*=\s*1|OR\s+'1'\s*=\s*'1')/i.test(trimmed) && trimmed.includes("'")) {
      issues.push({
        type: 'SECURITY_INJECTION_RISK',
        severity: 'CRITICAL',
        isHeuristic: false,
        message: 'Potential unparameterized SQL injection pattern detected (e.g. inline tautology OR 1=1 or comment delimiter). Always use parameterized placeholders (?, $1).'
      });
    }

    // 4. Performance: SELECT * Anti-Pattern
    if (/SELECT\s+\*\s+FROM/i.test(trimmed)) {
      issues.push({
        type: 'PERFORMANCE_SELECT_ALL',
        severity: 'MEDIUM',
        isHeuristic: false,
        message: 'Anti-pattern "SELECT *": Retrieves unneeded columns and text/blob attributes, preventing covering index scans and increasing I/O overhead.'
      });
    }

    // 5. Performance: Missing LIMIT / Bounded Pagination
    if (upper.startsWith('SELECT') && !upper.includes('LIMIT') && !upper.includes('TOP ') && !upper.includes('FETCH FIRST')) {
      issues.push({
        type: 'PERFORMANCE_UNBOUNDED_RESULT',
        severity: 'LOW',
        isHeuristic: true,
        message: 'Query lacks an explicit LIMIT or pagination clause. For large production tables, this may exhaust database buffers or application memory.'
      });
    }

    // 6. Performance: Leading Wildcard LIKE '%text' (Non-sargable predicate)
    if (/LIKE\s+['"]%[^'"]+['"]/i.test(trimmed)) {
      issues.push({
        type: 'PERFORMANCE_NON_SARGABLE_LIKE',
        severity: 'HIGH',
        isHeuristic: false,
        message: 'Leading wildcard predicate (LIKE "%value%"): B-tree indexes cannot be used for leading wildcards, forcing a full table scan.'
      });
    }

    // 7. Structure: Implicit Comma Join
    if (/FROM\s+[a-zA-Z0-9_]+\s*,\s*[a-zA-Z0-9_]+/i.test(trimmed)) {
      issues.push({
        type: 'STRUCTURE_CARTESIAN_JOIN',
        severity: 'HIGH',
        isHeuristic: true,
        message: 'Implicit comma cross-join detected. Use explicit ANSI JOIN syntax (INNER JOIN ... ON ...) to prevent unintended Cartesian products.'
      });
    }

    // 8. Performance: Index Analysis with Schema Cross-Check
    // Extract table from query
    const tableMatch = trimmed.match(/FROM\s+["`]?([a-zA-Z0-9_]+)["`]?/i);
    const tableName = tableMatch ? tableMatch[1] : null;

    if (tableName && schema && Array.isArray(schema.tables)) {
      const targetTable = schema.tables.find(t => t.name.toLowerCase() === tableName.toLowerCase());
      if (targetTable) {
        // Extract WHERE columns
        const whereMatch = trimmed.match(/WHERE\s+([^;]+)/i);
        if (whereMatch) {
          const whereClause = whereMatch[1];
          const colMatches = whereClause.match(/([a-zA-Z0-9_]+)\s*(?:=|<|>|IN|LIKE)/gi);
          if (colMatches) {
            colMatches.forEach(m => {
              const colName = m.split(/\s*(=|<|>|IN|LIKE)/i)[0].trim().replace(/["`]/g, '');
              const existingIdx = targetTable.indexes.find(idx => idx.columns.includes(colName));

              if (existingIdx) {
                // Table already has index for this column
                issues.push({
                  type: 'INDEX_VERIFIED',
                  severity: 'INFO',
                  isHeuristic: false,
                  message: `Predicate column "${colName}" on table "${targetTable.name}" is already covered by existing index "${existingIdx.name}". No duplicate index needed.`
                });
              } else if (targetTable.primaryKey.includes(colName)) {
                issues.push({
                  type: 'INDEX_VERIFIED',
                  severity: 'INFO',
                  isHeuristic: false,
                  message: `Column "${colName}" is the primary key of "${targetTable.name}" and automatically indexed.`
                });
              } else {
                // Potential missing index candidate - note write overhead trade-off
                indexRecommendations.push({
                  table: targetTable.name,
                  column: colName,
                  reason: `Query filters on "${colName}" but no existing index covers this column in "${targetTable.name}".`,
                  writeOverheadNote: 'Adding an index will accelerate SELECT queries but introduces slight overhead on INSERT/UPDATE operations.',
                  suggestedSql: `CREATE INDEX IF NOT EXISTS "idx_${targetTable.name}_${colName}" ON "${targetTable.name}" ("${colName}");`
                });
              }
            });
          }
        }
      }
    }

    // 9. Generate Optimized SQL preview
    let optimizedSql = trimmed;
    let explanation = 'No structural optimizations were strictly required.';
    let estimatedImpact = 'Baseline latency.';

    if (/SELECT\s+\*\s+FROM/i.test(optimizedSql)) {
      if (tableName && schema?.tables) {
        const t = schema.tables.find(x => x.name.toLowerCase() === tableName.toLowerCase());
        const projection = t ? t.columns.slice(0, 4).map(c => `"${c.name}"`).join(', ') : 'id, created_at';
        optimizedSql = optimizedSql.replace(/SELECT\s+\*\s+FROM/i, `SELECT ${projection} FROM`);
      } else {
        optimizedSql = optimizedSql.replace(/SELECT\s+\*\s+FROM/i, 'SELECT id, created_at, status FROM');
      }
      explanation = 'Replaced wildcard SELECT * with explicit projection columns and appended safety LIMIT clause.';
      estimatedImpact = 'Reduces network egress bandwidth and enables index-only execution paths.';
    }

    if (!upper.includes('LIMIT') && upper.startsWith('SELECT')) {
      optimizedSql = `${optimizedSql.replace(/;?\s*$/, '')} LIMIT 50;`;
      explanation += ' Added defensive LIMIT 50 pagination constraint.';
    }

    const safetyRisk = isDestructive ? 'DESTRUCTIVE' : issues.some(i => i.severity === 'HIGH' || i.severity === 'CRITICAL') ? 'POTENTIALLY_SLOW' : 'SAFE';

    return {
      originalSql: sql,
      optimizedSql,
      databaseType: dbType,
      isReadOnly,
      issues,
      indexRecommendations,
      explanation,
      estimatedImpact,
      safetyRisk
    };
  }
}
