import { Router } from 'express';
import { store } from '../db/store.js';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';
import { SAMPLE_DATABASES } from '../adapters/SampleDatabases.js';
import { ReviewEngine } from '../engine/ReviewEngine.js';

import { sanitizeProject } from '../utils/sanitize.js';

const router = Router();

router.get('/', authenticate, async (req, res) => {
  const userId = req.user.id;
  let projects = store.getProjects(userId);

  if (projects.length === 0) {
    const sample = SAMPLE_DATABASES[0];
    const defaultProject = {
      id: `PRJ-${Date.now()}`,
      userId,
      name: 'Default Workspace',
      description: 'Initial workspace container for database review and optimization.',
      databaseType: 'sqlite',
      connectionStatus: 'CONNECTED',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const config = {
      type: 'sqlite',
      isSample: true,
      sampleId: sample.id,
      name: sample.name
    };
    defaultProject.connectionConfig = config;

    store.createProject(defaultProject);

    try {
      const adapter = await AdapterFactory.createAdapter(defaultProject.id, config);
      await adapter.testConnection();

      const settings = store.getSettings();
      const { review, recommendations } = await ReviewEngine.runReview(defaultProject.id, adapter, settings.maxProfileRows);

      store.createReview(review);
      store.saveRecommendations(defaultProject.id, recommendations);
      store.updateProject(defaultProject.id, {
        lastReviewId: review.id,
        latestHealthScore: review.healthScore,
        totalFindings: review.findings.length,
        criticalFindings: review.findings.filter(f => f.severity === 'CRITICAL').length
      });
    } catch (e) {
      console.error('Error auto-seeding initial workspace review:', e);
    }

    projects = store.getProjects(userId);
  }

  res.json({ success: true, projects: projects.map(sanitizeProject) });
});

// Create workspace / project
router.post('/', authenticate, async (req, res) => {
  try {
    const userId = req.user.id;
    const { name, description, databaseType } = req.body;

    if (!name || !name.trim()) {
      res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Workspace name is required.' } });
      return;
    }

    const newProject = {
      id: `PRJ-${Date.now()}`,
      userId,
      name: name.trim(),
      description: (description || '').trim(),
      databaseType: databaseType || 'sqlite',
      connectionStatus: 'DISCONNECTED',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    store.createProject(newProject);
    res.status(201).json({ success: true, project: newProject });
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'PROJECT_CREATE_FAILED', message: err.message || 'Failed to create workspace' } });
  }
});

// Rename / Update workspace
router.patch('/:id', authenticate, requireProjectOwner, (req, res) => {
  const { name, description } = req.body;
  const updates = {};
  if (name) updates.name = name.trim();
  if (description !== undefined) updates.description = description.trim();

  const updated = store.updateProject(req.params.id, updates);
  if (!updated) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Workspace not found.' } });
    return;
  }
  res.json({ success: true, project: sanitizeProject(updated) });
});

// Get project details
router.get('/:id', authenticate, requireProjectOwner, (req, res) => {
  const project = store.getProjectById(req.params.id, req.user.id);
  if (!project) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Workspace not found.' } });
    return;
  }
  res.json({ success: true, project: sanitizeProject(project) });
});

// Delete project
router.delete('/:id', authenticate, requireProjectOwner, (req, res) => {
  const success = store.deleteProject(req.params.id, req.user.id);
  if (!success) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Workspace not found or could not be deleted.' } });
    return;
  }
  AdapterFactory.removeAdapter(req.params.id);
  res.json({ success: true, message: 'Workspace removed successfully.' });
});

export default router;
