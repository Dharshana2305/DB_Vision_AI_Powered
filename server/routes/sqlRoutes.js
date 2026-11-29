import { Router } from 'express';
import { getOrConnectAdapter } from '../utils/adapters.js';
import { store } from '../db/store.js';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';
import { SQLOptimizer } from '../ai/SQLOptimizer.js';
import { validateReadOnlySQL } from '../utils/sqlSecurity.js';
import { syncProjectAfterChange } from '../utils/remediation.js';

const router = Router();

// Analyze SQL
router.post('/projects/:id/sql/analyze', authenticate, requireProjectOwner, async (req, res) => {
  const { sql } = req.body;
  if (!sql) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'SQL string is required.' } });
    return;
  }

  const adapter = await getOrConnectAdapter(req.params.id, req.user.id);
  let schema;
  if (adapter) {
    try {
      schema = await adapter.extractSchema();
    } catch {
      // ignore
    }
  }

  if (adapter?.type === 'mongodb') {
    try {
      const plan = await adapter.explainQuery(sql);
      const analysis = {
        originalSql: sql,
        optimizedSql: sql,
        databaseType: 'mongodb',
        isReadOnly: true,
        issues: plan.issues.map(message => ({
          type: 'MONGO_QUERY_PLAN',
          severity: /collection scan/i.test(message) ? 'HIGH' : 'MEDIUM',
          isHeuristic: false,
          message
        })),
        indexRecommendations: plan.suggestions,
        explanation: `${plan.verdict} Stages: ${plan.stages.join(' → ') || 'n/a'} • examined ${plan.docsExamined} documents, returned ${plan.returned} in ${plan.executionTimeMs}ms${plan.indexName ? ` using index "${plan.indexName}"` : ''}.`,
        estimatedImpact: plan.suggestions.length > 0
          ? 'Creating the suggested index avoids scanning the whole collection.'
          : 'No change required - the query already uses an efficient plan.',
        safetyRisk: 'SAFE',
        mongoPlan: plan
      };
      res.json({ success: true, analysis });
    } catch (err) {
      res.status(400).json({ success: false, error: { code: 'ANALYSIS_FAILED', message: err.message || 'Could not analyse the MongoDB query.' } });
    }
    return;
  }

  const analysis = SQLOptimizer.analyze(sql, schema);
  res.json({ success: true, analysis });
});

// Execute approved read-only query
router.post('/projects/:id/sql/execute', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const { sql, maxRows = 100 } = req.body;

  if (!sql) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'SQL query is required.' } });
    return;
  }

  const adapter = await getOrConnectAdapter(projectId, req.user.id);
  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Database is not connected.' } });
    return;
  }

  if (adapter.type !== 'mongodb') {
    const validation = validateReadOnlySQL(sql);
    if (!validation.isSafe) {
      res.status(400).json({
        success: false,
        error: { code: 'SECURITY_BLOCKED', message: `Execution rejected: ${validation.reason}` }
      });
      return;
    }
  }

  try {
    const result = await adapter.executeQuery(sql, { maxRows: Number(maxRows) });

    store.addAuditLog({
      id: `LOG-${Date.now()}`,
      projectId,
      userId: req.user.id,
      action: 'QUERY_EXECUTED',
      targetObject: 'Read-Only Query',
      details: `Executed read-only SQL: ${sql.slice(0, 100)}... returned ${result.rowCount} rows in ${result.executionTimeMs}ms`,
      sqlExecuted: sql,
      result: 'SUCCESS',
      timestamp: new Date().toISOString()
    });

    res.json({ success: true, result });
  } catch (err) {
    res.status(400).json({ success: false, error: { code: 'QUERY_FAILED', message: err.message || 'Query execution failed' } });
  }
});

// Create an index suggested by the MongoDB query-plan analysis
router.post('/projects/:id/mongo/create-index', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const { operation } = req.body || {};
  const adapter = await getOrConnectAdapter(projectId, req.user.id);

  if (!adapter || adapter.type !== 'mongodb') {
    res.status(400).json({ success: false, error: { code: 'UNSUPPORTED', message: 'This action is only available for MongoDB connections.' } });
    return;
  }
  if (!operation?.collection || !operation?.createIndex || typeof operation.createIndex !== 'object') {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'A createIndex operation with a collection is required.' } });
    return;
  }

  const safeOp = { collection: String(operation.collection), createIndex: operation.createIndex, options: { name: operation.options?.name } };
  const result = await adapter.executeModification(JSON.stringify([safeOp]));
  if (!result.success) {
    res.status(400).json({ success: false, error: { code: 'INDEX_FAILED', message: result.message } });
    return;
  }

  store.addAuditLog({
    id: `LOG-${Date.now()}`,
    projectId,
    userId: req.user.id,
    action: 'FIX_APPLIED',
    targetObject: safeOp.collection,
    details: `Created MongoDB index suggested by the query optimizer: ${result.message}`,
    sqlExecuted: JSON.stringify(safeOp),
    result: 'SUCCESS',
    timestamp: new Date().toISOString()
  });
  await syncProjectAfterChange(projectId, adapter, `Index created: ${safeOp.options.name || safeOp.collection}`);

  res.json({ success: true, message: result.message });
});

// Benchmark query
router.post('/projects/:id/sql/benchmark', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const { sql, optimizedSql } = req.body;

  if (!sql) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'SQL is required.' } });
    return;
  }

  const earlyAdapter = await getOrConnectAdapter(projectId, req.user.id);
  const skipSqlValidation = earlyAdapter?.type === 'mongodb';

  const originalValidation = skipSqlValidation ? { isSafe: true } : validateReadOnlySQL(sql);
  if (!originalValidation.isSafe) {
    res.status(400).json({
      success: false,
      error: { code: 'SECURITY_BLOCKED', message: `Original query rejected: ${originalValidation.reason}` }
    });
    return;
  }

  if (optimizedSql && !skipSqlValidation) {
    const optValidation = validateReadOnlySQL(optimizedSql);
    if (!optValidation.isSafe) {
      res.status(400).json({
        success: false,
        error: { code: 'SECURITY_BLOCKED', message: `Optimized query rejected: ${optValidation.reason}` }
      });
      return;
    }
  }

  const adapter = await getOrConnectAdapter(projectId, req.user.id);
  if (!adapter || !adapter.benchmarkQuery) {
    res.status(400).json({ success: false, error: { code: 'UNSUPPORTED', message: 'Query benchmark is not supported by current adapter or database is disconnected.' } });
    return;
  }

  try {
    const originalBench = await adapter.benchmarkQuery(sql, 3);
    let optimizedBench;
    let improvementPct = 0;

    if (optimizedSql) {
      try {
        optimizedBench = await adapter.benchmarkQuery(optimizedSql, 3);
        if (originalBench.averageExecutionMs > 0) {
          improvementPct = Math.round(((originalBench.averageExecutionMs - optimizedBench.averageExecutionMs) / originalBench.averageExecutionMs) * 100);
        }
      } catch (err) {
        console.warn('Optimized benchmark error:', err);
      }
    }

    res.json({
      success: true,
      original: originalBench,
      optimized: optimizedBench,
      improvementPct: Math.max(0, improvementPct)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'BENCHMARK_FAILED', message: err.message || 'Benchmarking failed' } });
  }
});

export default router;
