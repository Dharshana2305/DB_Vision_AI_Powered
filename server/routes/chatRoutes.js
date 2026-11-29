import { Router } from 'express';
import { getOrConnectAdapter } from '../utils/adapters.js';
import { store } from '../db/store.js';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';
import { SAMPLE_DATABASES } from '../adapters/SampleDatabases.js';
import { SQLiteAdapter } from '../adapters/SQLiteAdapter.js';
import { AIService } from '../ai/AIService.js';

const router = Router();

// Get chat history for specific database or active database
router.get('/projects/:id/chat', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const databaseKey = req.query.databaseKey;
  const activeDbKey = store.getDatabaseKey(projectId);
  const targetDbKey = databaseKey || activeDbKey;
  const messages = store.getChatMessages(projectId, targetDbKey);
  const availableDatabases = store.getChatDatabases(projectId);

  res.json({
    success: true,
    messages,
    databaseKey: targetDbKey,
    activeDatabaseKey: activeDbKey,
    availableDatabases
  });
});

// Clear chat history for specific database
router.delete('/projects/:id/chat', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const databaseKey = req.query.databaseKey;
  const activeDbKey = store.getDatabaseKey(projectId);
  const targetDbKey = databaseKey || activeDbKey;

  store.clearChatMessages(projectId, targetDbKey);

  res.json({
    success: true,
    message: 'Chat history cleared successfully for this database.',
    databaseKey: targetDbKey
  });
});

// Short-lived cache for live schema extraction (only used when no stored review snapshot exists)
const schemaCache = new Map();

/** Saves the user message and gathers everything the Copilot needs - fast (no live schema scan when avoidable). */
async function prepareChat(req) {
  const projectId = req.params.id;
  const { message, databaseKey } = req.body || {};
  const activeDbKey = store.getDatabaseKey(projectId);
  const targetDbKey = databaseKey || activeDbKey;

  store.addChatMessage(projectId, {
    id: `MSG-${Date.now()}-U`,
    role: 'user',
    content: message.trim(),
    timestamp: new Date().toISOString()
  }, targetDbKey);

  const latestReview = store.getReviews(projectId)[0];
  let schema = latestReview?.schemaSnapshot;

  // No audit yet: use a cached or live extraction
  if (!schema) {
    const cached = schemaCache.get(projectId);
    if (cached && Date.now() - cached.at < 60000) {
      schema = cached.schema;
    } else {
      const adapter = await getOrConnectAdapter(projectId, req.user.id);
      if (adapter) {
        try {
          schema = await adapter.extractSchema();
          schemaCache.set(projectId, { at: Date.now(), schema });
        } catch (e) {
          console.warn('Schema extraction for chat failed:', e.message);
        }
      }
    }
  }

  if (!schema) {
    const project = store.getProjectById(projectId);
    const sample = SAMPLE_DATABASES.find(s => s.id === project?.connectionConfig?.sampleId) || SAMPLE_DATABASES[0];
    try {
      const fallbackAdapter = new SQLiteAdapter({ rawSql: sample.schemaSql, databaseName: sample.name });
      await fallbackAdapter.connect();
      schema = await fallbackAdapter.extractSchema();
    } catch (err) {
      console.warn('Fallback schema load error:', err);
    }
  }

  return {
    projectId,
    targetDbKey,
    schema,
    healthScore: latestReview?.healthScore,
    findings: latestReview?.findings || [],
    history: store.getChatMessages(projectId, targetDbKey)
  };
}

function storeAssistantMessage(projectId, targetDbKey, result) {
  const assistantMsg = {
    id: `MSG-${Date.now()}-A`,
    role: 'assistant',
    content: result.content,
    provider: result.provider,
    contextUsed: result.contextUsed,
    ...(result.sqlGenerated ? { sqlGenerated: result.sqlGenerated } : {}),
    timestamp: new Date().toISOString()
  };
  store.addChatMessage(projectId, assistantMsg, targetDbKey);
  return assistantMsg;
}

// Send chat message (non-streaming; kept for compatibility)
router.post('/projects/:id/chat', authenticate, requireProjectOwner, async (req, res) => {
  const { message } = req.body || {};
  if (!message || !message.trim()) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Message content is required.' } });
    return;
  }

  try {
    const ctx = await prepareChat(req);
    const result = await AIService.chat({
      projectId: ctx.projectId,
      userMessage: message.trim(),
      schema: ctx.schema,
      healthScore: ctx.healthScore,
      findings: ctx.findings,
      chatHistory: ctx.history
    });
    const assistantMsg = storeAssistantMessage(ctx.projectId, ctx.targetDbKey, result);
    res.json({ success: true, message: assistantMsg, databaseKey: ctx.targetDbKey, availableDatabases: store.getChatDatabases(ctx.projectId) });
  } catch (err) {
    console.error('Chat error:', err);
    res.status(500).json({ success: false, error: { code: 'AI_CHAT_ERROR', message: err.message || 'Chat service error' } });
  }
});

// Send chat message with a live token stream (Server-Sent Events)
router.post('/projects/:id/chat/stream', authenticate, requireProjectOwner, async (req, res) => {
  const { message } = req.body || {};
  if (!message || !message.trim()) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Message content is required.' } });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  const send = obj => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`); };

  const abort = new AbortController();
  res.on('close', () => abort.abort());

  try {
    const ctx = await prepareChat(req);
    send({ type: 'start' });
    const result = await AIService.chat({
      projectId: ctx.projectId,
      userMessage: message.trim(),
      schema: ctx.schema,
      healthScore: ctx.healthScore,
      findings: ctx.findings,
      chatHistory: ctx.history
    }, text => send({ type: 'token', text }), abort.signal);

    const assistantMsg = storeAssistantMessage(ctx.projectId, ctx.targetDbKey, result);
    send({ type: 'done', message: assistantMsg, databaseKey: ctx.targetDbKey, availableDatabases: store.getChatDatabases(ctx.projectId) });
  } catch (err) {
    console.error('Chat stream error:', err);
    send({ type: 'error', message: err.message || 'Chat service error' });
  } finally {
    res.end();
  }
});

// Explain My Database
router.post('/projects/:id/explain', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const adapter = await getOrConnectAdapter(projectId, req.user.id);

  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Database is not connected.' } });
    return;
  }

  try {
    const schema = await adapter.extractSchema();
    const result = await AIService.explainDatabase(schema);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'EXPLAIN_FAILED', message: err.message || 'Failed to explain database' } });
  }
});

export default router;
