import { Router } from 'express';
import { store } from '../db/store.js';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';
import { prepareExecutableFix, prepareExecutableRollback } from '../utils/fixUtils.js';
import { syncProjectAfterChange, stripSqlComments } from '../utils/remediation.js';

const router = Router();

function findMatchingRec(projectId, findingId) {
  return store.getRecommendations(projectId).find(r => r.findingId === findingId);
}

async function resolveAdapter(projectId, project) {
  let adapter = AdapterFactory.getActiveAdapter(projectId);
  if (!adapter && project?.connectionConfig) {
    try {
      adapter = await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (err) {
      console.warn('Auto-reconnecting adapter failed:', err.message);
    }
  }
  return adapter;
}

// Get findings for project
router.get('/projects/:id/findings', authenticate, requireProjectOwner, (req, res) => {
  const findings = store.getFindings(req.params.id);
  res.json({ success: true, findings });
});

// Update finding (notes, status)
router.patch('/findings/:id', authenticate, async (req, res) => {
  const { notes, status, projectId } = req.body || {};
  const allowedStatus = ['OPEN', 'ACKNOWLEDGED', 'DISMISSED'];

  if (status !== undefined && !allowedStatus.includes(status)) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: `Status must be one of: ${allowedStatus.join(', ')}.` } });
    return;
  }

  const updated = store.updateFinding(req.params.id, {
    ...(notes !== undefined ? { notes: String(notes) } : {}),
    ...(status !== undefined ? { status } : {})
  });

  if (!updated) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Finding not found.' } });
    return;
  }

  if (status !== undefined && projectId) {
    const project = store.getProjectById(projectId, req.user.id);
    if (project) {
      await syncProjectAfterChange(projectId, null, status === 'OPEN' ? `Re-opened: ${updated.title}` : `Reviewed: ${updated.title}`);
      store.addAuditLog({
        id: `LOG-${Date.now()}`,
        projectId,
        userId: req.user.id,
        action: status === 'OPEN' ? 'FINDING_REOPENED' : 'FINDING_ACKNOWLEDGED',
        targetObject: updated.databaseObject || updated.title,
        details: `Finding "${updated.title}" marked as ${status}${notes ? ` (${notes})` : ''}.`,
        result: 'SUCCESS',
        timestamp: new Date().toISOString()
      });
    }
  }

  res.json({ success: true, finding: updated });
});

// Directly apply fix for a finding with explicit validation
router.post('/findings/:id/apply-fix', authenticate, async (req, res) => {
  const findingId = req.params.id;
  const { projectId } = req.body || {};

  if (!projectId) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'ProjectId is required.' } });
    return;
  }

  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied.' } });
    return;
  }

  if (!project.fixCopyOf) {
    res.status(409).json({ success: false, error: { code: 'COPY_REQUIRED', message: 'Fixes are applied to a copy of the database. Use "Fix in a copy" so your original stays untouched.' } });
    return;
  }

  const finding = store.getFindings(projectId).find(f => f.id === findingId);
  if (!finding) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Finding not found.' } });
    return;
  }

  const adapter = await resolveAdapter(projectId, project);
  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Database connection is not active. Please reconnect the database.' } });
    return;
  }

  let liveSchema;
  try { liveSchema = await adapter.extractSchema(); } catch { liveSchema = undefined; }
  const { executableSql, isGovernance } = prepareExecutableFix(finding.suggestedFix || '', finding.table, adapter.type, liveSchema);
  if (!executableSql || isGovernance) {
    res.status(400).json({
      success: false,
      error: { code: 'MANUAL_STEPS_REQUIRED', message: 'This finding is advisory and needs a manual change (application code or data migration). Use "Mark as Reviewed" once it has been handled.' }
    });
    return;
  }

  try {
    const modRes = await adapter.executeModification(executableSql);
    if (!modRes.success) {
      res.status(400).json({
        success: false,
        error: { code: 'FIX_EXECUTION_FAILED', message: `Database execution failed: ${modRes.message}` }
      });
      return;
    }

    const updatedFinding = store.updateFinding(findingId, { status: 'APPLIED' });
    const matchingRec = findMatchingRec(projectId, findingId);
    if (matchingRec) {
      store.updateRecommendation(matchingRec.id, {
        status: 'APPLIED',
        appliedAt: new Date().toISOString(),
        appliedResult: `Applied fix: ${executableSql.slice(0, 100)}`,
        errorMessage: undefined
      });
    }

    await syncProjectAfterChange(projectId, adapter, `Fix applied: ${finding.title}`);

    const auditLog = {
      id: `LOG-${Date.now()}`,
      projectId,
      userId: req.user.id,
      action: 'FIX_APPLIED',
      targetObject: `${finding.table || finding.databaseObject}${finding.column ? `.${finding.column}` : ''}`,
      details: `Applied validated fix for "${finding.title}".`,
      sqlExecuted: executableSql,
      result: 'SUCCESS',
      timestamp: new Date().toISOString()
    };
    store.addAuditLog(auditLog);

    res.json({
      success: true,
      message: `Fix applied successfully for "${finding.title}".`,
      finding: updatedFinding,
      auditLog
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: { code: 'FIX_EXECUTION_FAILED', message: err.message || 'Failed to apply fix on database' }
    });
  }
});

// Rollback finding fix
router.post('/findings/:id/rollback-fix', authenticate, async (req, res) => {
  const findingId = req.params.id;
  const { projectId } = req.body || {};

  if (!projectId) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'ProjectId is required.' } });
    return;
  }

  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied.' } });
    return;
  }

  const finding = store.getFindings(projectId).find(f => f.id === findingId);
  if (!finding) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Finding not found.' } });
    return;
  }

  const matchingRec = findMatchingRec(projectId, findingId);
  const rollbackAdapter = await resolveAdapter(projectId, project);
  const cleanRollbackSql = prepareExecutableRollback(
    finding.rollbackSql || matchingRec?.rollbackOperation || '',
    finding.table,
    rollbackAdapter?.type || project.databaseType
  );

  if (!cleanRollbackSql) {
    res.status(400).json({
      success: false,
      error: { code: 'NO_ROLLBACK_SQL', message: 'No automated rollback is available for this change.' }
    });
    return;
  }

  const adapter = await resolveAdapter(projectId, project);
  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Database connection is not active.' } });
    return;
  }

  try {
    const modRes = await adapter.executeModification(cleanRollbackSql);
    if (!modRes.success) {
      throw new Error(modRes.message || 'Execution error');
    }

    const updatedFinding = store.updateFinding(findingId, { status: 'OPEN' });
    if (matchingRec) {
      store.updateRecommendation(matchingRec.id, {
        status: 'ROLLED_BACK',
        appliedResult: `Rolled back: ${cleanRollbackSql}`
      });
    }

    await syncProjectAfterChange(projectId, adapter, `Rolled back: ${finding.title}`);

    store.addAuditLog({
      id: `LOG-${Date.now()}`,
      projectId,
      userId: req.user.id,
      action: 'ROLLBACK_EXECUTED',
      targetObject: `${finding.table || finding.databaseObject}${finding.column ? `.${finding.column}` : ''}`,
      details: `Rolled back fix for finding "${finding.title}".`,
      sqlExecuted: cleanRollbackSql,
      result: 'SUCCESS',
      timestamp: new Date().toISOString()
    });

    res.json({
      success: true,
      message: `Rollback executed successfully for "${finding.title}".`,
      finding: updatedFinding
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: { code: 'ROLLBACK_FAILED', message: err.message || 'Failed to rollback fix on database' }
    });
  }
});

export default router;
