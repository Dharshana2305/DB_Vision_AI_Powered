// Load .env before any module reads process.env
import 'dotenv/config';
import express from 'express';
import Layer from 'express/lib/router/layer.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

import authRoutes from './server/routes/authRoutes.js';
import projectRoutes from './server/routes/projectRoutes.js';
import databaseRoutes from './server/routes/databaseRoutes.js';
import reviewRoutes from './server/routes/reviewRoutes.js';
import findingRoutes from './server/routes/findingRoutes.js';
import recommendationRoutes from './server/routes/recommendationRoutes.js';
import sqlRoutes from './server/routes/sqlRoutes.js';
import chatRoutes from './server/routes/chatRoutes.js';
import reportRoutes from './server/routes/reportRoutes.js';
import settingsRoutes from './server/routes/settingsRoutes.js';
import fixCopyRoutes from './server/routes/fixCopyRoutes.js';
import migrationRoutes from './server/routes/migrationRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

/**
 * Express 4 does not catch rejected promises from async route handlers. An unhandled
 * rejection would crash the whole Node process (Node >= 15), which the browser sees as
 * "Network error when attempting to fetch resource". Forward them to the error middleware.
 */
const originalHandleRequest = Layer.prototype.handle_request;
Layer.prototype.handle_request = function patchedHandleRequest(req, res, next) {
  const fn = this.handle;
  if (fn.length > 3) return next();
  try {
    const result = fn(req, res, next);
    if (result && typeof result.catch === 'function') result.catch(next);
  } catch (err) {
    next(err);
  }
};
void originalHandleRequest;

process.on('unhandledRejection', reason => {
  console.error('Unhandled promise rejection (server kept alive):', reason);
});
process.on('uncaughtException', err => {
  console.error('Uncaught exception (server kept alive):', err);
});

async function startServer() {
  const app = express();

  // Middleware
  app.use(express.json({ limit: '200mb' }));
  app.use(express.urlencoded({ extended: true, limit: '200mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'DB Vision — AI-Powered Database Reviewer',
      engine: 'Ollama AI (Local)',
      timestamp: new Date().toISOString()
    });
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api', databaseRoutes);
  app.use('/api', reviewRoutes);
  app.use('/api', findingRoutes);
  app.use('/api', fixCopyRoutes);
  app.use('/api', migrationRoutes);
  app.use('/api', recommendationRoutes);
  app.use('/api', sqlRoutes);
  app.use('/api', chatRoutes);
  app.use('/api', reportRoutes);

  // Unknown API endpoints must answer with JSON, never with the SPA html
  app.use('/api', (req, res) => {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `API endpoint not found: ${req.method} ${req.originalUrl}` } });
  });

  // Vite middleware for development / static serving in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Runtime data (db.json, uploads, working copies) lives inside the project folder.
        // Without this, every save made Vite think source files changed and reload the page.
        watch: {
          ignored: ['**/data/**', '**/node_modules/**', '**/.git/**', '**/*.sqlite', '**/*.sqlite3', '**/*.db', '**/db.json*', '**/.env*']
        }
      },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Error handling middleware (must be registered last)
  app.use((err, _req, res, _next) => {
    console.error('Unhandled Server Error:', err);
    if (res.headersSent) return;
    const status = err.status || err.statusCode || 500;
    res.status(status).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: err.message || 'Internal Server Error' }
    });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DB Vision AI Reviewer server running at http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
