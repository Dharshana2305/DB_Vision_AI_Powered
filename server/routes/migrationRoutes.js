import { Router } from 'express';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { getOrConnectAdapter } from '../utils/adapters.js';
import { encryptCredential } from '../utils/crypto.js';
import { store } from '../db/store.js';
import { normalizeEngine } from '../migration/typeMap.js';
import {
  SUPPORTED_PAIRS,
  ENGINE_LABELS,
  assertSupportedPair,
  previewMigration,
  runMigration,
  openTargetAdapter,
  createDownloadWriter,
  createLiveWriter,
  startJob,
  getJob,
  publicJob
} from '../migration/MigrationService.js';

const router = Router();

const fail = (res, status, code, message) =>
  res.status(status).json({ success: false, error: { code, message } });

async function sourceAdapter(req, res) {
  const adapter = await getOrConnectAdapter(req.params.id, req.user.id);
  if (!adapter) {
    fail(res, 400, 'NOT_CONNECTED', 'Connect a database to this workspace first (Connect Database).');
    return null;
  }
  return adapter;
}

// Which conversions are possible for this workspace
router.get('/projects/:id/migration/options', authenticate, requireProjectOwner, async (req, res) => {
  const adapter = await sourceAdapter(req, res);
  if (!adapter) return;
  const source = normalizeEngine(adapter.type);
  res.json({
    success: true,
    source: { engine: source, label: ENGINE_LABELS[source] },
    pairs: SUPPORTED_PAIRS.map(p => ({ ...p, fromLabel: ENGINE_LABELS[p.from], toLabel: ENGINE_LABELS[p.to], available: p.from === source })),
    targets: SUPPORTED_PAIRS.filter(p => p.from === source).map(p => ({ engine: p.to, label: ENGINE_LABELS[p.to] }))
  });
});

// Dry run: converted schema, type mapping and warnings. Nothing is written.
router.post('/projects/:id/migration/preview', authenticate, requireProjectOwner, async (req, res) => {
  const adapter = await sourceAdapter(req, res);
  if (!adapter) return;
  const target = normalizeEngine(req.body?.targetType);
  try {
    assertSupportedPair(normalizeEngine(adapter.type), target);
    res.json({ success: true, preview: await previewMigration(adapter, target) });
  } catch (err) {
    fail(res, 400, 'PREVIEW_FAILED', err.message);
  }
});

// Start a conversion job. mode: 'download' (file) | 'execute' (write to a live target server)
router.post('/projects/:id/migration/start', authenticate, requireProjectOwner, async (req, res) => {
  const adapter = await sourceAdapter(req, res);
  if (!adapter) return;

  const { mode = 'download', targetType, target: targetCfg, options = {} } = req.body || {};
  const target = normalizeEngine(targetType);
  try {
    assertSupportedPair(normalizeEngine(adapter.type), target);
  } catch (err) {
    return fail(res, 400, 'UNSUPPORTED_PAIR', err.message);
  }
  if (!['download', 'execute'].includes(mode)) return fail(res, 400, 'BAD_REQUEST', 'mode must be "download" or "execute".');
  if (mode === 'execute' && target === 'sqlite') return fail(res, 400, 'BAD_REQUEST', 'SQLite output is a file: use download mode.');

  // Connect to the target before starting so credential errors are reported immediately
  let targetAdapter = null;
  if (mode === 'execute') {
    try {
      targetAdapter = await openTargetAdapter({ ...targetCfg, type: target }, encryptCredential);
    } catch (err) {
      return fail(res, 400, 'TARGET_CONNECTION_FAILED', err.message);
    }
  }

  const job = startJob({
    projectId: req.params.id,
    userId: req.user.id,
    mode,
    targetType: target,
    run: async onProgress => {
      const writer = mode === 'execute' ? await createLiveWriter(target, targetAdapter) : createDownloadWriter(target);
      const result = await runMigration({
        adapter,
        targetType: target,
        writer,
        options: { dropIfExists: Boolean(options.dropIfExists) },
        onProgress
      });
      return { warnings: result.warnings, file: result.file };
    }
  });

  store.addAuditLog({
    id: `LOG-${Date.now()}`,
    projectId: req.params.id,
    userId: req.user.id,
    action: 'DATABASE_CONVERSION',
    targetObject: `${normalizeEngine(adapter.type)} -> ${target}`,
    details: mode === 'execute'
      ? `Converted workspace database to ${ENGINE_LABELS[target]} on ${targetCfg?.host || 'remote server'}`
      : `Generated ${ENGINE_LABELS[target]} conversion file`,
    result: 'SUCCESS',
    timestamp: new Date().toISOString()
  });

  res.json({ success: true, job: publicJob(job) });
});

router.get('/projects/:id/migration/jobs/:jobId', authenticate, requireProjectOwner, (req, res) => {
  const job = getJob(req.params.jobId);
  if (!job || job.projectId !== req.params.id || job.userId !== req.user.id) return fail(res, 404, 'NOT_FOUND', 'Conversion job not found (it may have expired).');
  res.json({ success: true, job: publicJob(job) });
});

router.get('/projects/:id/migration/jobs/:jobId/download', authenticate, requireProjectOwner, (req, res) => {
  const job = getJob(req.params.jobId);
  if (!job || job.projectId !== req.params.id || job.userId !== req.user.id) return fail(res, 404, 'NOT_FOUND', 'Conversion job not found (it may have expired).');
  if (!job.file) return fail(res, 400, 'NO_FILE', 'This job has no downloadable file yet.');
  res.setHeader('Content-Type', job.file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${job.file.filename}"`);
  res.send(job.file.body);
});

export default router;
