import { Router } from 'express';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { store } from '../db/store.js';
import { createFixCopy } from '../services/FixService.js';
import { sanitizeProject } from '../utils/sanitize.js';

const router = Router();

/**
 * Fixes are never applied to the original database. This endpoint copies it
 * (e.g. "check" -> "check(1)"), fixes the copy and returns the new workspace.
 */
router.post('/projects/:id/fix-copy', authenticate, requireProjectOwner, async (req, res) => {
  const project = store.getProjectById(req.params.id, req.user.id);
  if (!project) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    return;
  }
  if (project.fixCopyOf) {
    res.status(400).json({ success: false, error: { code: 'ALREADY_COPY', message: 'This workspace is already a fix copy. Apply the fixes directly.' } });
    return;
  }
  if (!project.connectionConfig) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Connect a database first.' } });
    return;
  }

  const { scope = 'all', ids = [] } = req.body || {};
  if (!['all', 'findings', 'recommendations'].includes(scope)) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid scope.' } });
    return;
  }

  try {
    const out = await createFixCopy({ project, user: req.user, scope, ids: Array.isArray(ids) ? ids : [] });
    res.status(201).json({ success: true, ...out, project: sanitizeProject(out.project) });
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'FIX_COPY_FAILED', message: err.message || 'Could not create the fixed copy.' } });
  }
});

export default router;
