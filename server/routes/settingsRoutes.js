import { Router } from 'express';
import { store } from '../db/store.js';
import { authenticate } from '../middleware/auth.js';
import { OllamaClient } from '../ai/OllamaClient.js';
import { updateEnvFile } from '../utils/envFile.js';

const router = Router();

// Get settings
router.get('/', authenticate, (_req, res) => {
  res.json({ success: true, settings: store.getSettings() });
});

// Update settings (every signed-in user, including the demo guest, can tune their local AI endpoint)
router.patch('/', authenticate, (req, res) => {
  const updates = req.body;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Settings payload must be an object.' } });
    return;
  }

  if (typeof updates.ollamaBaseUrl === 'string' && updates.ollamaBaseUrl.trim()) {
    try {
      const u = new URL(updates.ollamaBaseUrl.trim());
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error('bad protocol');
    } catch {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_URL', message: 'Ollama Base URL must be a valid http(s) address, e.g. http://localhost:11434' }
      });
      return;
    }
  }

  const before = store.getSettings();
  const settings = store.updateSettings(updates);

  // Keep the .env file in sync so the values survive restarts and match the config files
  let envSync = { synced: false };
  try {
    const envUpdates = {};
    if (settings.ollamaModel !== before.ollamaModel || process.env.OLLAMA_MODEL !== settings.ollamaModel) {
      envUpdates.OLLAMA_MODEL = settings.ollamaModel;
    }
    if (settings.ollamaBaseUrl !== before.ollamaBaseUrl || process.env.OLLAMA_BASE_URL !== settings.ollamaBaseUrl) {
      envUpdates.OLLAMA_BASE_URL = settings.ollamaBaseUrl;
    }
    if (Object.keys(envUpdates).length > 0) {
      const result = updateEnvFile(envUpdates);
      envSync = { synced: true, keys: result.updated, file: '.env' };
    } else {
      envSync = { synced: true, keys: [], file: '.env' };
    }
  } catch (err) {
    console.warn('Could not write .env:', err.message);
    envSync = { synced: false, error: err.message };
  }

  res.json({ success: true, settings, envSync });
});

// Test Ollama endpoint
router.post('/test-ollama', authenticate, async (req, res) => {
  const settings = store.getSettings();
  const url = req.body?.baseUrl || settings.ollamaBaseUrl;

  try {
    const health = await OllamaClient.checkHealth(url, { force: true });
    const model = settings.ollamaModel;
    const modelInstalled = Boolean(health.models?.some(m => m === model || m.startsWith(`${model}:`) || m.startsWith(model)));

    let message;
    if (!health.available) {
      message = `Ollama is not reachable at ${url} (${health.error || 'connection refused'}). Start it with "ollama serve". DB Vision keeps working with the built-in rule engine.`;
    } else if (!modelInstalled) {
      message = `Ollama is running, but model "${model}" is not installed. Run: ollama pull ${model}`;
    } else {
      message = `Connected to Ollama. Model "${model}" is ready (${health.models.length} model(s) installed).`;
    }

    // The request itself succeeded even if Ollama is offline; report the status in the payload.
    res.json({ success: health.available && modelInstalled, reachable: health.available, modelInstalled, message, health });
  } catch (err) {
    res.json({ success: false, reachable: false, modelInstalled: false, message: err.message || 'Error checking Ollama', health: { available: false } });
  }
});

// System info for diagnostics
router.get('/system-info', authenticate, async (_req, res) => {
  const settings = store.getSettings();
  let health = { available: false, models: [] };
  try {
    health = await OllamaClient.checkHealth(settings.ollamaBaseUrl, { force: true });
  } catch {
    // offline/unreachable
  }

  const diagnostics = {
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    uptimeSeconds: Math.round(process.uptime()),
    memoryUsageMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    ollamaReachable: Boolean(health.available),
    ollamaBaseUrl: settings.ollamaBaseUrl,
    ollamaModel: settings.ollamaModel,
    availableModels: health.models || [],
    activeProjectsCount: store.getProjectCount(),
    scoringEngineVersion: 'v2.2-evidence-based',
    environment: process.env.NODE_ENV || 'development'
  };

  res.json({
    success: true,
    diagnostics,
    ...diagnostics,
    ollama: {
      baseUrl: settings.ollamaBaseUrl,
      defaultModel: settings.ollamaModel,
      reachable: diagnostics.ollamaReachable,
      availableModels: diagnostics.availableModels
    }
  });
});

export default router;
