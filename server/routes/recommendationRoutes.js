import { Router } from 'express';
import fs from 'fs';
import { store } from '../db/store.js';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';
import { SQLiteAdapter } from '../adapters/SQLiteAdapter.js';
import { ReviewEngine } from '../engine/ReviewEngine.js';
import { prepareExecutableRollback, prepareExecutableFix } from '../utils/fixUtils.js';
import { syncProjectAfterChange, stripSqlComments } from '../utils/remediation.js';
import { applyFindings } from '../services/FixService.js';

const router = Router();

// Get all recommendations for project (Protected with Ownership Check)
router.get('/projects/:id/recommendations', authenticate, requireProjectOwner, (req, res) => {
  let recommendations = store.getRecommendations(req.params.id);
  if (recommendations.length === 0) {
    const reviews = store.getReviews(req.params.id);
    if (reviews.length > 0 && reviews[0].findings?.length > 0) {
      recommendations = ReviewEngine.buildRecommendations(req.params.id, reviews[0].findings);
      store.saveRecommendations(req.params.id, recommendations);
      recommendations = store.getRecommendations(req.params.id);
    }
  }
  res.json({ success: true, recommendations });
});

// Helper to validate and execute a single remediation operation with honest reporting
async function executeRemediationOperation(rec, adapter, userEmail) {
  if (!rec.proposedOperation || rec.proposedOperation.trim().startsWith('--')) {
    return {
      success: false,
      isAdvisory: true,
      error: 'This recommendation provides architectural guidance and requires manual engineering review. No automated DDL is safe to execute blindly.'
    };
  }

  const depTable = rec.safetyChecks?.dependencies?.[0] || '';
  let liveSchema;
  try { liveSchema = await adapter.extractSchema(); } catch { liveSchema = undefined; }
  const { executableSql, isGovernance } = prepareExecutableFix(rec.proposedOperation, depTable, adapter.type, liveSchema);

  if (!executableSql || isGovernance) {
    return {
      success: false,
      isAdvisory: true,
      error: 'No validated executable SQL available for this recommendation type.'
    };
  }

  // Pre-validate that table exists in schema if known
  try {
    const schema = await adapter.extractSchema();
    const tableNames = (schema.tables || []).map(t => t.name.toLowerCase());
    if (depTable && !tableNames.includes(depTable.toLowerCase())) {
      return {
        success: false,
        error: `Target table "${depTable}" does not exist in active database schema.`
      };
    }
  } catch {
    // schema check non-fatal
  }

  // Execute directly with real adapter
  try {
    const modRes = await adapter.executeModification(executableSql);
    if (!modRes.success) {
      return {
        success: false,
        sql: executableSql,
        error: modRes.message || 'Database rejected the modification.'
      };
    }
    return {
      success: true,
      sql: executableSql,
      affectedRows: modRes.affectedRows || 0
    };
  } catch (err) {
    return {
      success: false,
      sql: executableSql,
      error: err.message || 'Execution failed'
    };
  }
}

// Approve and Apply Recommendation (Strict Per-Operation Validation; Honest Failure Reporting)
router.post('/recommendations/:id/approve', authenticate, async (req, res) => {
  const recId = req.params.id;
  const { projectId } = req.body;

  if (!projectId) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'ProjectId is required.' } });
    return;
  }

  // IDOR Protection: Verify caller owns target project
  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied. You do not own this project.' } });
    return;
  }

  if (!project.fixCopyOf) {
    res.status(409).json({ success: false, error: { code: 'COPY_REQUIRED', message: 'Fixes are applied to a copy of the database. Use "Fix in a copy" so your original stays untouched.' } });
    return;
  }

  const rec = store.getRecommendations(projectId).find(r => r.id === recId);
  if (!rec) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Recommendation not found.' } });
    return;
  }

  let adapter = AdapterFactory.getActiveAdapter(projectId);
  if (!adapter && project.connectionConfig) {
    try {
      adapter = await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (err) {
      console.warn('Auto-reconnecting adapter for recommendation approval failed:', err);
    }
  }

  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Active database connection not found for this project. Please reconnect database.' } });
    return;
  }

  // Per-operation validation and execution (NO FAKE GOVERNANCE FALLBACK)
  const opResult = await executeRemediationOperation(rec, adapter, req.user.email);

  // Advisory item inside a fix copy: record the approved policy in the copied database
  if (!opResult.success && opResult.isAdvisory) {
    const finding = store.getFindings(projectId).find(f => f.id === rec.findingId);
    if (finding) {
      const gov = await applyFindings({ projectId, adapter, findings: [finding], user: req.user });
      if (gov.recorded.length > 0) {
        await syncProjectAfterChange(projectId, adapter, `Policy recorded: ${rec.title}`);
        res.json({
          success: true,
          recommendation: store.getRecommendations(projectId).find(x => x.id === recId),
          message: 'Advisory item approved and recorded as a governance policy in the database.'
        });
        return;
      }
      if (gov.failed.length > 0) opResult.error = gov.failed[0].error;
    }
  }

  if (!opResult.success) {
    const errorMsg = opResult.error || 'Execution failed on target database.';
    if (!opResult.isAdvisory) {
      store.updateRecommendation(recId, {
        status: 'FAILED',
        errorMessage: errorMsg
      });
    }

    res.status(400).json({
      success: false,
      error: {
        code: opResult.isAdvisory ? 'ADVISORY_ONLY' : 'EXECUTION_FAILED',
        message: errorMsg,
        sqlAttempted: opResult.sql
      }
    });
    return;
  }

  // Genuine Success -> Update status to APPLIED
  const applyResult = `Successfully executed on database: ${opResult.sql.slice(0, 100)} (${opResult.affectedRows} affected)`;
  const updated = store.updateRecommendation(recId, {
    status: 'APPLIED',
    appliedAt: new Date().toISOString(),
    appliedResult: applyResult,
    errorMessage: undefined
  });

  // Update corresponding finding status
  store.updateFinding(rec.findingId, { status: 'APPLIED' });

  await syncProjectAfterChange(projectId, adapter, `Approved: ${rec.title}`);

  // Record verified Audit Log
  const auditLog = {
    id: `LOG-${Date.now()}`,
    projectId,
    userId: req.user.id,
    action: 'FIX_APPLIED',
    targetObject: rec.safetyChecks?.affectedObjects?.join(', ') || rec.title,
    details: `Applied fix "${rec.title}". ${applyResult}`,
    sqlExecuted: opResult.sql,
    result: 'SUCCESS',
    timestamp: new Date().toISOString()
  };
  store.addAuditLog(auditLog);

  res.json({ success: true, recommendation: updated, auditLog });
});

// Reject Recommendation
router.post('/recommendations/:id/reject', authenticate, (req, res) => {
  const recId = req.params.id;
  const { projectId, reason } = req.body;

  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied.' } });
    return;
  }

  const updated = store.updateRecommendation(recId, {
    status: 'REJECTED'
  });

  if (!updated) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Recommendation not found.' } });
    return;
  }

  store.updateFinding(updated.findingId, { status: 'REJECTED' });
  syncProjectAfterChange(projectId, null, `Rejected: ${updated.title}`).catch(() => {});

  store.addAuditLog({
    id: `LOG-${Date.now()}`,
    projectId,
    userId: req.user.id,
    action: 'RECOMMENDATION_REJECTED',
    targetObject: updated.title,
    details: `Rejected recommendation "${updated.title}". Reason: ${reason || 'User preference'}`,
    result: 'SUCCESS',
    timestamp: new Date().toISOString()
  });

  res.json({ success: true, recommendation: updated });
});

// Acknowledge an advisory recommendation (manual action completed / reviewed by an engineer)
router.post('/recommendations/:id/acknowledge', authenticate, async (req, res) => {
  const recId = req.params.id;
  const { projectId, note } = req.body || {};

  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied.' } });
    return;
  }

  const rec = store.getRecommendations(projectId).find(r => r.id === recId);
  if (!rec) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Recommendation not found.' } });
    return;
  }

  const updated = store.updateRecommendation(recId, {
    status: 'ACKNOWLEDGED',
    appliedAt: new Date().toISOString(),
    appliedResult: `Reviewed manually by ${req.user.email}${note ? `: ${note}` : ''}`,
    errorMessage: undefined
  });
  store.updateFinding(rec.findingId, { status: 'ACKNOWLEDGED' });
  await syncProjectAfterChange(projectId, null, `Reviewed: ${rec.title}`);

  store.addAuditLog({
    id: `LOG-${Date.now()}`,
    projectId,
    userId: req.user.id,
    action: 'RECOMMENDATION_ACKNOWLEDGED',
    targetObject: rec.title,
    details: `Advisory recommendation "${rec.title}" marked as reviewed.`,
    result: 'SUCCESS',
    timestamp: new Date().toISOString()
  });

  res.json({ success: true, recommendation: updated });
});

// Rollback an applied recommendation
router.post('/recommendations/:id/rollback', authenticate, async (req, res) => {
  const recId = req.params.id;
  const { projectId } = req.body;

  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied.' } });
    return;
  }

  const rec = store.getRecommendations(projectId).find(r => r.id === recId);
  if (!rec) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Recommendation not found.' } });
    return;
  }

  if (rec.status !== 'APPLIED') {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Only APPLIED recommendations can be rolled back.' } });
    return;
  }

  const rawRollbackSql = stripSqlComments(rec.rollbackOperation || '');

  if (!rawRollbackSql) {
    res.status(400).json({ success: false, error: { code: 'NO_ROLLBACK_SQL', message: 'No safe automated rollback SQL exists for this operation.' } });
    return;
  }

  let adapter = AdapterFactory.getActiveAdapter(projectId);
  if (!adapter && project.connectionConfig) {
    try {
      adapter = await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (err) {
      console.warn('Auto-reconnecting adapter for rollback failed:', err);
    }
  }

  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Database connection is not active.' } });
    return;
  }

  const cleanRollbackSql = prepareExecutableRollback(rawRollbackSql, rec.safetyChecks?.dependencies?.[0] || '', adapter.type);
  if (!cleanRollbackSql) {
    res.status(400).json({ success: false, error: { code: 'NO_ROLLBACK_SQL', message: 'No safe automated rollback exists for this operation on this database engine.' } });
    return;
  }

  try {
    const modRes = await adapter.executeModification(cleanRollbackSql);
    if (!modRes.success) {
      throw new Error(modRes.message || 'Rollback SQL execution failed');
    }

    const updated = store.updateRecommendation(recId, {
      status: 'ROLLED_BACK',
      appliedResult: `Rolled back with: ${cleanRollbackSql}`
    });

    store.updateFinding(rec.findingId, { status: 'OPEN' });

    await syncProjectAfterChange(projectId, adapter, `Rolled back: ${rec.title}`);

    store.addAuditLog({
      id: `LOG-${Date.now()}`,
      projectId,
      userId: req.user.id,
      action: 'ROLLBACK_EXECUTED',
      targetObject: rec.title,
      details: `Rollback applied successfully: ${cleanRollbackSql}`,
      sqlExecuted: cleanRollbackSql,
      result: 'SUCCESS',
      timestamp: new Date().toISOString()
    });

    res.json({ success: true, recommendation: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'ROLLBACK_FAILED', message: err.message || 'Rollback failed' } });
  }
});

// Granular Batch Remediation: Validates and executes operations individually with transparent reporting
// Replaces previous blind approve-all that forced fake successes into _schema_governance
router.post('/projects/:id/recommendations/batch-approve', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const { recommendationIds } = req.body; // array of IDs to approve, or omitted to run eligible pending

  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    return;
  }

  if (!project.fixCopyOf) {
    res.status(409).json({ success: false, error: { code: 'COPY_REQUIRED', message: 'Fixes are applied to a copy of the database. Use "Fix in a copy" so your original stays untouched.' } });
    return;
  }

  let adapter = AdapterFactory.getActiveAdapter(projectId);
  if (!adapter && project.connectionConfig) {
    try {
      adapter = await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (err) {
      res.status(400).json({ success: false, error: { code: 'CONNECTION_FAILED', message: `Database error: ${err.message}` } });
      return;
    }
  }

  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Active database connection not found.' } });
    return;
  }

  let recs = store.getRecommendations(projectId);
  let targets = Array.isArray(recommendationIds) && recommendationIds.length > 0
    ? recs.filter(r => recommendationIds.includes(r.id) && r.status !== 'APPLIED' && r.status !== 'ACKNOWLEDGED')
    : recs.filter(r => !['APPLIED', 'REJECTED', 'ACKNOWLEDGED'].includes(r.status));

  const results = {
    totalRequested: targets.length,
    applied: [],
    failed: [],
    skippedAdvisory: []
  };

  for (const rec of targets) {
    const op = await executeRemediationOperation(rec, adapter, req.user.email);
    if (op.success) {
      store.updateRecommendation(rec.id, {
        status: 'APPLIED',
        appliedAt: new Date().toISOString(),
        appliedResult: `Applied: ${op.sql.slice(0, 100)}`
      });
      store.updateFinding(rec.findingId, { status: 'APPLIED' });
      results.applied.push({ id: rec.id, title: rec.title, sql: op.sql });
    } else if (op.isAdvisory) {
      const finding = store.getFindings(projectId).find(f => f.id === rec.findingId);
      const gov = finding
        ? await applyFindings({ projectId, adapter, findings: [finding], user: req.user })
        : { recorded: [], failed: [] };
      if (gov.recorded.length > 0) {
        results.recorded = [...(results.recorded || []), { id: rec.id, title: rec.title }];
      } else {
        results.skippedAdvisory.push({ id: rec.id, title: rec.title, reason: gov.failed[0]?.error || op.error });
      }
    } else {
      store.updateRecommendation(rec.id, {
        status: 'FAILED',
        errorMessage: op.error
      });
      results.failed.push({ id: rec.id, title: rec.title, error: op.error, sql: op.sql });
    }
  }

  const syncedReview = await syncProjectAfterChange(projectId, adapter, `Batch remediation (${targets.length} fixes)`);
  const updatedScore = syncedReview?.healthScore || null;

  store.addAuditLog({
    id: `LOG-${Date.now()}`,
    projectId,
    userId: req.user.id,
    action: 'BATCH_REMEDIATION_EXECUTED',
    targetObject: `${results.applied.length} fixes applied`,
    details: `Executed verified batch remediation: ${results.applied.length} succeeded, ${results.failed.length} failed, ${results.skippedAdvisory.length} advisory requiring manual action.`,
    result: results.failed.length === 0 ? 'SUCCESS' : 'PARTIAL_SUCCESS',
    timestamp: new Date().toISOString()
  });

  res.json({
    success: true,
    results,
    updatedScore,
    recommendations: store.getRecommendations(projectId)
  });
});

// Legacy route compatibility for UI button: redirect through verified batch remediation
router.post('/projects/:id/recommendations/approve-all', authenticate, requireProjectOwner, (req, res, next) => {
  // Delegate directly to the granular verified batch runner
  req.url = `/projects/${req.params.id}/recommendations/batch-approve`;
  router.handle(req, res, next);
});

// Fix All route: verified batch remediation with honest feedback
router.post('/projects/:id/fix-all', authenticate, requireProjectOwner, (req, res, next) => {
  req.url = `/projects/${req.params.id}/recommendations/batch-approve`;
  router.handle(req, res, next);
});

// Export & Download Database (.sqlite or .sql)
router.get('/projects/:id/export', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const format = ((req.query.format) || 'sqlite').toLowerCase();
  const project = store.getProjectById(projectId, req.user.id);

  if (!project) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    return;
  }

  let adapter = AdapterFactory.getActiveAdapter(projectId);
  if (!adapter && project.connectionConfig) {
    try {
      adapter = await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (err) {
      res.status(400).json({ success: false, error: { code: 'CONNECTION_FAILED', message: `Database error: ${err.message}` } });
      return;
    }
  }

  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Active database connection not found.' } });
    return;
  }

  const activeDbKey = store.getDatabaseKey(projectId);
  const activeDbName = store.formatDbKeyName(activeDbKey);
  const cleanBaseName = (project.connectionConfig?.name || project.name || 'database').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/\.(sqlite|db|sql)$/i, '');

  try {
    if (adapter instanceof SQLiteAdapter) {
      if (format === 'sql') {
        const sqlDump = adapter.exportSqlDump();
        const filename = `${cleanBaseName}_verified.sql`;

        store.addAuditLog({
          id: `LOG-${Date.now()}`,
          projectId,
          userId: req.user.id,
          action: 'DATABASE_EXPORTED',
          targetObject: filename,
          details: `Exported database SQL script "${filename}" (${Math.round(Buffer.byteLength(sqlDump) / 1024)} KB)`,
          result: 'SUCCESS',
          timestamp: new Date().toISOString()
        });

        res.setHeader('Content-Type', 'application/sql; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(sqlDump);
        return;
      } else {
        const binaryDb = adapter.exportBinaryDatabase();
        const filename = `${cleanBaseName}_verified.sqlite`;

        store.addAuditLog({
          id: `LOG-${Date.now()}`,
          projectId,
          userId: req.user.id,
          action: 'DATABASE_EXPORTED',
          targetObject: filename,
          details: `Exported binary database "${filename}" (${(binaryDb.length / (1024 * 1024)).toFixed(2)} MB)`,
          result: 'SUCCESS',
          timestamp: new Date().toISOString()
        });

        res.setHeader('Content-Type', 'application/vnd.sqlite3');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(binaryDb);
        return;
      }
    }

    // Schema export for other adapters
    const schema = await adapter.extractSchema();
    let sqlDump = `-- Verified Schema Export for ${schema.databaseName}\n-- Exported: ${new Date().toISOString()}\n\n`;
    for (const t of schema.tables || []) {
      const colDefs = (t.columns || []).map(c => `  "${c.name}" ${c.dataType}${c.isNullable ? '' : ' NOT NULL'}${c.defaultValue ? ` DEFAULT ${c.defaultValue}` : ''}`).join(',\n');
      const pkDef = (t.primaryKey || []).length > 0 ? `,\n  PRIMARY KEY (${t.primaryKey.map(k => `"${k}"`).join(', ')})` : '';
      sqlDump += `CREATE TABLE "${t.name}" (\n${colDefs}${pkDef}\n);\n\n`;
    }
    const filename = `${cleanBaseName}_schema.sql`;
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(sqlDump);
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'EXPORT_FAILED', message: err.message || 'Failed to export database' } });
  }
});

// Audit Logs - Segregated by Workspace & Database
router.get('/projects/:id/audit-logs', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const databaseKey = req.query.databaseKey;
  const activeDbKey = store.getDatabaseKey(projectId);
  const targetDbKey = databaseKey || activeDbKey;
  const logs = store.getAuditLogs(projectId, targetDbKey);
  const availableDatabases = store.getAuditDatabases(projectId);

  res.json({
    success: true,
    auditLogs: logs,
    databaseKey: targetDbKey,
    activeDatabaseKey: activeDbKey,
    availableDatabases
  });
});

// Reset Audit (Clears review cache and runs a fresh scan)
router.post('/projects/:id/reset-audit', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    return;
  }

  // Restore pristine source for samples / .sql imports so a re-scan reflects the original schema
  if (project.connectionConfig?.isSample || /\.sql$/i.test(project.connectionConfig?.filePath || '')) {
    try {
      AdapterFactory.removeAdapter(projectId);
      AdapterFactory.discardWorkingCopy(projectId, project.connectionConfig);
      await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (e) {
      console.warn('Re-creating adapter on reset:', e);
    }
  }

  let adapter = AdapterFactory.getActiveAdapter(projectId);
  if (!adapter && project.connectionConfig) {
    try {
      adapter = await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (e) {
      console.warn('Reconnecting adapter on reset:', e);
    }
  }

  store.resetProjectReviewData(projectId);

  let freshReview = null;
  let freshRecommendations = [];
  if (adapter) {
    try {
      const reviewResult = await ReviewEngine.runReview(projectId, adapter, 500, { resetApplied: true });
      store.createReview(reviewResult.review, false);
      store.saveRecommendations(projectId, reviewResult.recommendations);
      freshReview = reviewResult.review;
      freshRecommendations = reviewResult.recommendations;
    } catch (err) {
      console.warn('Fresh review on reset failed:', err);
    }
  }

  const openCount = freshReview?.findings?.filter(f => f.status !== 'APPLIED')?.length || 0;
  const criticalCount = freshReview?.findings?.filter(f => f.severity === 'CRITICAL')?.length || 0;

  store.updateProject(projectId, {
    lastReviewId: freshReview?.id,
    latestHealthScore: freshReview?.healthScore,
    totalFindings: openCount,
    criticalFindings: criticalCount
  });

  const activeDbKey = store.getDatabaseKey(projectId);
  const activeDbName = store.formatDbKeyName(activeDbKey);

  store.addAuditLog({
    id: `LOG-${Date.now()}`,
    projectId,
    userId: req.user.id,
    action: 'AUDIT_RESET',
    targetObject: activeDbName,
    details: `Reset audit and re-scanned database "${activeDbName}". Found ${openCount} open findings.`,
    result: 'SUCCESS',
    timestamp: new Date().toISOString()
  });

  res.json({
    success: true,
    message: `Audit successfully reset. ${openCount} issues identified.`,
    review: freshReview,
    recommendations: freshRecommendations,
    openCount
  });
});

export default router;
