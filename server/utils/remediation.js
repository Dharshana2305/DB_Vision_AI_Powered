import { store } from '../db/store.js';
import { HealthScorer } from '../engine/HealthScorer.js';

/** Finding statuses that no longer count as "open" issues. */
export const CLOSED_STATUSES = ['APPLIED', 'REJECTED', 'DISMISSED', 'ACKNOWLEDGED'];

export function isOpenFinding(f) {
  return !CLOSED_STATUSES.includes(f.status);
}

export function stripSqlComments(sql) {
  return (sql || '')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0 && !l.startsWith('--'))
    .join('\n')
    .trim();
}

/** Copy profiling statistics from the previous snapshot onto a freshly extracted schema. */
function mergeProfileStats(fresh, previous) {
  if (!previous?.tables) return fresh;
  for (const table of fresh.tables || []) {
    const old = previous.tables.find(t => t.name === table.name);
    if (!old) continue;
    for (const col of table.columns || []) {
      const oc = (old.columns || []).find(c => c.name === col.name);
      if (oc && oc.nullPercentage !== undefined) {
        col.nullCount = oc.nullCount;
        col.nullPercentage = oc.nullPercentage;
        col.distinctCount = oc.distinctCount;
        col.sampleValues = oc.sampleValues;
        col.piiFlag = oc.piiFlag;
      }
    }
  }
  return fresh;
}

/**
 * After any change to the live database or to finding statuses, refresh the latest
 * review snapshot, recompute the health score and persist project counters.
 */
export async function syncProjectAfterChange(projectId, adapter, label) {
  const reviews = store.getReviews(projectId);
  const latest = reviews[0];
  if (!latest) return null;

  if (adapter) {
    try {
      const refreshed = await adapter.extractSchema();
      latest.schemaSnapshot = mergeProfileStats(refreshed, latest.schemaSnapshot);
    } catch (err) {
      console.warn('Schema refresh after change failed:', err.message);
    }
  }

  latest.healthScore = HealthScorer.calculate(latest.findings, { checks: latest.checks });

  const open = latest.findings.filter(isOpenFinding);
  store.updateProject(projectId, {
    latestHealthScore: latest.healthScore,
    totalFindings: open.length,
    criticalFindings: open.filter(f => f.severity === 'CRITICAL').length
  });
  if (label) store.addSnapshot(projectId, latest, label, 'CHANGE');
  store.save();
  return latest;
}
