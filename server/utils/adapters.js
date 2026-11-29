import { store } from '../db/store.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';

/**
 * Returns the live adapter for a project, transparently reconnecting from the saved
 * connection config when the in-memory connection was lost (e.g. after a server restart).
 */
export async function getOrConnectAdapter(projectId, userId) {
  let adapter = AdapterFactory.getActiveAdapter(projectId);
  if (adapter) return adapter;

  const project = store.getProjectById(projectId, userId);
  if (project?.connectionConfig) {
    try {
      adapter = await AdapterFactory.createAdapter(projectId, project.connectionConfig);
    } catch (err) {
      console.warn('Auto-reconnect failed:', err.message);
    }
  }
  return adapter || null;
}
