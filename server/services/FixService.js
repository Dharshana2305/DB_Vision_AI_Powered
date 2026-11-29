import path from 'path';
import { store } from '../db/store.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';
import { ReviewEngine } from '../engine/ReviewEngine.js';
import { prepareExecutableFix, buildGovernanceSql } from '../utils/fixUtils.js';
import { isOpenFinding } from '../utils/remediation.js';

/** Runs a full audit, stores it and refreshes the project counters. */
export async function runAndStoreReview(projectId, adapter, userId, label) {
  const settings = store.getSettings();
  const { review, recommendations } = await ReviewEngine.runReview(projectId, adapter, settings.maxProfileRows);
  store.createReview(review, label);
  store.saveRecommendations(projectId, recommendations);

  const open = review.findings.filter(isOpenFinding);
  store.updateProject(projectId, {
    lastReviewId: review.id,
    latestHealthScore: review.healthScore,
    totalFindings: open.length,
    criticalFindings: open.filter(f => f.severity === 'CRITICAL').length
  });

  store.addAuditLog({
    id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    projectId,
    userId,
    action: 'REVIEW_CREATED',
    targetObject: review.schemaSnapshot.databaseName,
    details: `Audit executed. Health score ${review.healthScore.overall}/100, ${open.length} open findings.`,
    result: 'SUCCESS',
    timestamp: new Date().toISOString()
  });
  return { review, recommendations };
}

/** "check" -> "check(1)", then "check(2)" ... (unique among the user's workspaces) */
export function nextCopyName(userId, baseName) {
  const base = String(baseName).replace(/\(\d+\)\s*$/, '').trim();
  const taken = new Set(store.getProjects(userId).map(p => p.name));
  let n = 1;
  while (taken.has(`${base}(${n})`)) n++;
  return { name: `${base}(${n})`, index: n, base };
}

function governanceOperation(finding, rec, userEmail, dbType) {
  if (dbType === 'mongodb') {
    return JSON.stringify([{
      collection: '_schema_governance',
      insertOne: {
        recommendation_id: rec?.id || '',
        finding_id: finding.id,
        title: finding.title,
        guidance: finding.recommendation || finding.description || '',
        approved_by: userEmail || 'admin',
        approved_at: new Date().toISOString(),
        status: 'APPROVED'
      }
    }]);
  }
  return buildGovernanceSql(
    { id: rec?.id || '', findingId: finding.id, title: finding.title, guidance: finding.recommendation || finding.description || '' },
    userEmail,
    dbType
  );
}

/**
 * Applies every given finding to the database behind `adapter`.
 *  - findings with executable SQL / Mongo operations are executed
 *  - advisory findings (no automatic SQL) are recorded as an approved policy decision in
 *    the `_schema_governance` table / collection and marked "reviewed"
 */
export async function applyFindings({ projectId, adapter, findings, user }) {
  const result = { applied: [], recorded: [], failed: [] };
  let schema;
  try {
    schema = await adapter.extractSchema();
  } catch {
    schema = undefined;
  }
  const recs = store.getRecommendations(projectId);

  for (const f of findings) {
    if (!isOpenFinding(f)) continue;
    const rec = recs.find(r => r.findingId === f.id);
    const { executableSql, isGovernance } = prepareExecutableFix(f.suggestedFix || '', f.table, adapter.type, schema);

    if (executableSql && !isGovernance) {
      let res;
      try {
        res = await adapter.executeModification(executableSql);
      } catch (err) {
        res = { success: false, message: err.message };
      }

      if (res.success) {
        store.updateFinding(f.id, { status: 'APPLIED' });
        if (rec) {
          store.updateRecommendation(rec.id, {
            status: 'APPLIED',
            appliedAt: new Date().toISOString(),
            appliedResult: `Applied: ${executableSql.slice(0, 100)}`,
            errorMessage: undefined
          });
        }
        store.addAuditLog({
          id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          projectId,
          userId: user.id,
          action: 'FIX_APPLIED',
          targetObject: `${f.table || f.databaseObject}${f.column ? `.${f.column}` : ''}`,
          details: `Applied fix for "${f.title}".`,
          sqlExecuted: executableSql,
          result: 'SUCCESS',
          timestamp: new Date().toISOString()
        });
        result.applied.push({ id: f.id, title: f.title });
      } else {
        if (rec) store.updateRecommendation(rec.id, { status: 'FAILED', errorMessage: res.message });
        result.failed.push({ id: f.id, title: f.title, error: res.message, sql: executableSql });
      }
      continue;
    }

    // Advisory item: record the approved decision inside the database
    try {
      const op = governanceOperation(f, rec, user.email, adapter.type);
      const res = await adapter.executeModification(op);
      if (!res.success) throw new Error(res.message);

      store.updateFinding(f.id, { status: 'ACKNOWLEDGED' });
      if (rec) {
        store.updateRecommendation(rec.id, {
          status: 'ACKNOWLEDGED',
          appliedAt: new Date().toISOString(),
          appliedResult: 'Policy decision recorded in _schema_governance',
          errorMessage: undefined
        });
      }
      store.addAuditLog({
        id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        projectId,
        userId: user.id,
        action: 'GOVERNANCE_RECORDED',
        targetObject: f.table || f.databaseObject,
        details: `Advisory finding "${f.title}" approved and recorded as a governance policy.`,
        sqlExecuted: typeof op === 'string' ? op.slice(0, 600) : undefined,
        result: 'SUCCESS',
        timestamp: new Date().toISOString()
      });
      result.recorded.push({ id: f.id, title: f.title });
    } catch (err) {
      result.failed.push({ id: f.id, title: f.title, error: err.message });
    }
  }
  return result;
}

/**
 * Creates a copy of the project's database (named e.g. "check(1)"), registers it as a new
 * workspace, audits it and applies the requested fixes to the COPY only.
 */
export async function createFixCopy({ project, user, scope = 'all', ids = [] }) {
  const original = AdapterFactory.getActiveAdapter(project.id)
    || await AdapterFactory.createAdapter(project.id, project.connectionConfig);
  if (!original?.cloneDatabase) {
    throw new Error(`Copying is not supported for ${project.databaseType} databases.`);
  }

  const { name: copyName, index } = nextCopyName(user.id, project.name);
  const newId = `PRJ-${Date.now()}`;
  const cfg = project.connectionConfig || {};

  // 1. Physically copy the database
  let cloneInfo;
  let newConfig;
  if (original.type === 'sqlite') {
    const safe = copyName.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const target = path.join(process.cwd(), 'data', 'uploads', `${newId}-${safe}.sqlite`);
    cloneInfo = await original.cloneDatabase(copyName, target);
    newConfig = { type: 'sqlite', name: `${copyName}.sqlite`, filePath: target, originalName: `${copyName}.sqlite` };
  } else {
    const srcDb = cfg.databaseName || cfg.database || 'database';
    const base = String(srcDb).replace(/[^a-zA-Z0-9_]/g, '_');
    let attempt = index;
    let lastError;
    for (; attempt < index + 15; attempt++) {
      const newDb = `${base}_fix${attempt}`;
      try {
        cloneInfo = await original.cloneDatabase(newDb);
        lastError = undefined;
        break;
      } catch (err) {
        lastError = err;
        if (!/already exists/i.test(err.message)) break;
      }
    }
    if (!cloneInfo) throw lastError || new Error('Could not create the database copy.');
    newConfig = {
      ...cfg,
      databaseName: cloneInfo.databaseName,
      database: cloneInfo.database,
      ...(cloneInfo.authSource ? { authSource: cloneInfo.authSource } : {})
    };
  }

  // 2. Register the copy as a new workspace
  const now = new Date().toISOString();
  store.createProject({
    id: newId,
    userId: user.id,
    name: copyName,
    description: `Fixed copy of "${project.name}". The original database was not modified.`,
    databaseType: project.databaseType,
    connectionStatus: 'CONNECTED',
    connectionConfig: newConfig,
    fixCopyOf: project.id,
    fixCopyOfName: project.name,
    createdAt: now,
    updatedAt: now
  });

  const adapter = await AdapterFactory.createAdapter(newId, newConfig);

  // 3. Audit the untouched copy (this becomes the "before" snapshot)
  const first = await runAndStoreReview(newId, adapter, user.id, 'Initial scan (copy of original)');
  const beforeScore = first.review.healthScore.overall;
  const beforeOpen = first.review.findings.filter(isOpenFinding).length;

  // 4. Decide which findings to fix
  const all = store.getFindings(newId);
  const remap = id => String(id).split(project.id).join(newId);
  let targets;
  if (scope === 'findings') {
    const wanted = new Set(ids.map(remap));
    targets = all.filter(f => wanted.has(f.id));
  } else if (scope === 'recommendations') {
    const wanted = new Set(ids.map(remap));
    const findingIds = new Set(store.getRecommendations(newId).filter(r => wanted.has(r.id)).map(r => r.findingId));
    targets = all.filter(f => findingIds.has(f.id));
  } else {
    targets = all;
  }

  // 5. Apply fixes to the copy and re-audit
  const results = await applyFindings({ projectId: newId, adapter, findings: targets, user });
  const second = await runAndStoreReview(newId, adapter, user.id, `After fixes (${results.applied.length + results.recorded.length} applied)`);

  store.addAuditLog({
    id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    projectId: newId,
    userId: user.id,
    action: 'FIX_COPY_CREATED',
    targetObject: copyName,
    details: `Created copy "${copyName}" of "${project.name}" and applied ${results.applied.length} fixes, recorded ${results.recorded.length} policies, ${results.failed.length} failed.`,
    result: results.failed.length === 0 ? 'SUCCESS' : 'PARTIAL_SUCCESS',
    timestamp: new Date().toISOString()
  });

  return {
    project: store.getProjects(user.id).find(p => p.id === newId),
    results,
    copyWarnings: cloneInfo.warnings || [],
    before: { score: beforeScore, openFindings: beforeOpen },
    after: {
      score: second.review.healthScore.overall,
      openFindings: second.review.findings.filter(isOpenFinding).length
    }
  };
}
