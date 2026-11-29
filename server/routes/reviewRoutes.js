import { Router } from 'express';
import { store } from '../db/store.js';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';
import { AdapterFactory } from '../adapters/AdapterFactory.js';
import { ReviewEngine } from '../engine/ReviewEngine.js';
import { isOpenFinding } from '../utils/remediation.js';
import { getOrConnectAdapter } from '../utils/adapters.js';

const router = Router();

// Run new review
router.post('/projects/:id/review/run', authenticate, requireProjectOwner, async (req, res) => {
  const projectId = req.params.id;
  const adapter = await getOrConnectAdapter(projectId, req.user.id);

  if (!adapter) {
    res.status(400).json({ success: false, error: { code: 'NO_CONNECTION', message: 'Database is not connected (or the saved file could not be opened). Please reconnect or upload the database again.' } });
    return;
  }

  try {
    const settings = store.getSettings();
    const { review, recommendations } = await ReviewEngine.runReview(projectId, adapter, settings.maxProfileRows);

    store.createReview(review);
    store.saveRecommendations(projectId, recommendations);

    const criticalCount = review.findings.filter(f => isOpenFinding(f) && f.severity === 'CRITICAL').length;
    const openFindingsCount = review.findings.filter(isOpenFinding).length;
    store.updateProject(projectId, {
      lastReviewId: review.id,
      latestHealthScore: review.healthScore,
      totalFindings: openFindingsCount,
      criticalFindings: criticalCount
    });

    store.addAuditLog({
      id: `LOG-${Date.now()}`,
      projectId,
      userId: req.user.id,
      action: 'REVIEW_CREATED',
      targetObject: review.schemaSnapshot.databaseName,
      details: `Executed comprehensive database audit. Health score: ${review.healthScore.overall}/100. Discovered ${openFindingsCount} open findings (${criticalCount} critical).`,
      result: 'SUCCESS',
      timestamp: new Date().toISOString()
    });

    res.status(201).json({ success: true, review, recommendations });
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'REVIEW_FAILED', message: err.message || 'Review execution failed' } });
  }
});

// List all reviews for project
router.get('/projects/:id/reviews', authenticate, requireProjectOwner, (req, res) => {
  const reviews = store.getReviews(req.params.id);
  res.json({ success: true, reviews });
});

// Get specific review
router.get('/projects/:id/reviews/:reviewId', authenticate, requireProjectOwner, (req, res) => {
  const review = store.getReviewById(req.params.reviewId);
  if (!review) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Review not found.' } });
    return;
  }
  res.json({ success: true, review });
});

// Compare two reviews
router.get('/projects/:id/compare', authenticate, requireProjectOwner, (req, res) => {
  const { r1, r2 } = req.query;
  const reviews = store.getReviews(req.params.id);

  if (!reviews || reviews.length === 0) {
    res.status(200).json({
      success: true,
      hasMultipleReviews: false,
      message: 'No reviews found for this workspace yet. Please run an automated audit first.',
      olderReview: null,
      newerReview: null,
      scoreDelta: 0,
      resolvedCount: 0,
      newCount: 0,
      persistentCount: 0,
      resolvedIssues: [],
      newIssues: [],
      persistentIssues: [],
      schemaDrift: {
        hasChanges: false,
        addedTables: [],
        removedTables: [],
        modifiedTables: [],
        totalTablesDelta: 0,
        totalColumnsDelta: 0,
        totalIndexesDelta: 0
      }
    });
    return;
  }

  if (reviews.length === 1) {
    const rev = reviews[0];
    const resolvedInCurrent = rev.findings.filter(f => f.status === 'APPLIED' || f.status === 'APPROVED');
    const openInCurrent = rev.findings.filter(f => f.status !== 'APPLIED' && f.status !== 'APPROVED');

    const singleComparison = {
      targetScore: rev.healthScore.overall,
      baseScore: rev.healthScore.overall,
      scoreDelta: 0,
      categoryDeltas: {},
      resolvedFindings: resolvedInCurrent,
      newFindings: [],
      persistentFindings: openInCurrent,
      schemaDrift: {
        hasChanges: false,
        addedTables: [],
        removedTables: [],
        modifiedTables: [],
        totalTablesDelta: 0,
        totalColumnsDelta: 0,
        totalIndexesDelta: 0
      },
      olderReview: {
        id: rev.id,
        date: rev.createdAt,
        overallScore: rev.healthScore.overall,
        categoryScores: rev.healthScore.categories
      },
      newerReview: {
        id: rev.id,
        date: rev.createdAt,
        overallScore: rev.healthScore.overall,
        categoryScores: rev.healthScore.categories
      }
    };

    res.status(200).json({
      success: true,
      hasMultipleReviews: false,
      isBaselineOnly: true,
      message: 'Initial baseline review. Apply changes and run another review to view full historical comparison.',
      comparison: singleComparison,
      olderReview: singleComparison.olderReview,
      newerReview: singleComparison.newerReview,
      scoreDelta: 0,
      resolvedCount: resolvedInCurrent.length,
      newCount: 0,
      persistentCount: openInCurrent.length,
      resolvedIssues: resolvedInCurrent,
      newIssues: [],
      persistentIssues: openInCurrent,
      schemaDrift: singleComparison.schemaDrift
    });
    return;
  }

  const reviewOlder = r1 ? store.getReviewById(r1) : (reviews[1] || reviews[0]);
  const reviewNewer = r2 ? store.getReviewById(r2) : reviews[0];

  if (!reviewOlder || !reviewNewer) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'One or both review records could not be found.' } });
    return;
  }

  const getFingerprint = (f) => `${f.category}|${f.databaseObject}|${f.title}`;

  const resolvedIssues = [];
  const persistentIssues = [];
  const newIssues = [];

  const olderMap = new Map(reviewOlder.findings.map(f => [getFingerprint(f), f]));
  const newerMap = new Map(reviewNewer.findings.map(f => [getFingerprint(f), f]));

  for (const fOld of reviewOlder.findings) {
    const fp = getFingerprint(fOld);
    const fNew = newerMap.get(fp);
    if (!fNew) {
      resolvedIssues.push({
        ...fOld,
        resolutionReason: 'Vulnerability mitigated in current database state',
        status: 'APPLIED'
      });
    } else if (fNew.status === 'APPLIED' || fNew.status === 'APPROVED') {
      resolvedIssues.push({
        ...fNew,
        resolutionReason: 'Remediated & verified in current review run',
        status: 'APPLIED'
      });
    } else {
      persistentIssues.push(fNew);
    }
  }

  for (const fNew of reviewNewer.findings) {
    const fp = getFingerprint(fNew);
    if (!olderMap.has(fp)) {
      if (fNew.status !== 'APPLIED' && fNew.status !== 'APPROVED') {
        newIssues.push(fNew);
      }
    }
  }

  const scoreDelta = reviewNewer.healthScore.overall - reviewOlder.healthScore.overall;

  const categoryDeltas = {};
  const olderCats = reviewOlder.healthScore?.categories || {};
  const newerCats = reviewNewer.healthScore?.categories || {};
  const allCatKeys = Array.from(new Set([...Object.keys(olderCats), ...Object.keys(newerCats)]));
  for (const key of allCatKeys) {
    categoryDeltas[key] = (newerCats[key] || 0) - (olderCats[key] || 0);
  }

  const oldTables = reviewOlder.schemaSnapshot?.tables || [];
  const newTables = reviewNewer.schemaSnapshot?.tables || [];
  const oldTableMap = new Map(oldTables.map(t => [t.name, t]));
  const newTableMap = new Map(newTables.map(t => [t.name, t]));

  const addedTables = newTables.filter(t => !oldTableMap.has(t.name)).map(t => ({
    name: t.name,
    columnsCount: t.columns?.length || 0,
    rowCount: t.rowCount || 0
  }));

  const removedTables = oldTables.filter(t => !newTableMap.has(t.name)).map(t => ({
    name: t.name,
    columnsCount: t.columns?.length || 0,
    rowCount: t.rowCount || 0
  }));

  const modifiedTables = [];

  for (const newTable of newTables) {
    const oldTable = oldTableMap.get(newTable.name);
    if (!oldTable) continue;

    const oldColMap = new Map((oldTable.columns || []).map(c => [c.name, c]));
    const newColMap = new Map((newTable.columns || []).map(c => [c.name, c]));

    const addedColumns = (newTable.columns || []).filter(c => !oldColMap.has(c.name)).map(c => `${c.name} (${c.dataType})`);
    const removedColumns = (oldTable.columns || []).filter(c => !newColMap.has(c.name)).map(c => `${c.name} (${c.dataType})`);
    const modifiedColumns = (newTable.columns || []).filter(c => {
      const oc = oldColMap.get(c.name);
      return oc && (oc.dataType !== c.dataType || oc.isNullable !== c.isNullable);
    }).map(c => {
      const oc = oldColMap.get(c.name);
      return `${c.name}: ${oc.dataType}${oc.isNullable ? '' : ' NOT NULL'} → ${c.dataType}${c.isNullable ? '' : ' NOT NULL'}`;
    });

    const oldIdxSet = new Set((oldTable.indexes || []).map(i => i.name));
    const newIdxSet = new Set((newTable.indexes || []).map(i => i.name));

    const addedIndexes = (newTable.indexes || []).filter(i => !oldIdxSet.has(i.name)).map(i => i.name);
    const removedIndexes = (oldTable.indexes || []).filter(i => !newIdxSet.has(i.name)).map(i => i.name);
    const rowCountDelta = (newTable.rowCount || 0) - (oldTable.rowCount || 0);

    if (
      addedColumns.length > 0 ||
      removedColumns.length > 0 ||
      modifiedColumns.length > 0 ||
      addedIndexes.length > 0 ||
      removedIndexes.length > 0 ||
      rowCountDelta !== 0
    ) {
      modifiedTables.push({
        tableName: newTable.name,
        addedColumns,
        removedColumns,
        modifiedColumns,
        addedIndexes,
        removedIndexes,
        rowCountDelta,
        currentRowCount: newTable.rowCount || 0
      });
    }
  }

  const schemaDrift = {
    hasChanges: addedTables.length > 0 || removedTables.length > 0 || modifiedTables.length > 0,
    addedTables,
    removedTables,
    modifiedTables,
    totalTablesDelta: newTables.length - oldTables.length,
    totalColumnsDelta: (reviewNewer.schemaSnapshot?.summary?.totalColumns || 0) - (reviewOlder.schemaSnapshot?.summary?.totalColumns || 0),
    totalIndexesDelta: (reviewNewer.schemaSnapshot?.summary?.totalIndexes || 0) - (reviewOlder.schemaSnapshot?.summary?.totalIndexes || 0)
  };

  const comparison = {
    targetScore: reviewNewer.healthScore.overall,
    baseScore: reviewOlder.healthScore.overall,
    scoreDelta,
    categoryDeltas,
    resolvedFindings: resolvedIssues,
    newFindings: newIssues,
    persistentFindings: persistentIssues,
    schemaDrift,
    olderReview: {
      id: reviewOlder.id,
      date: reviewOlder.createdAt,
      overallScore: reviewOlder.healthScore.overall,
      categoryScores: reviewOlder.healthScore.categories
    },
    newerReview: {
      id: reviewNewer.id,
      date: reviewNewer.createdAt,
      overallScore: reviewNewer.healthScore.overall,
      categoryScores: reviewNewer.healthScore.categories
    }
  };

  res.json({
    success: true,
    hasMultipleReviews: true,
    comparison,
    olderReview: comparison.olderReview,
    newerReview: comparison.newerReview,
    scoreDelta,
    categoryDeltas,
    resolvedCount: resolvedIssues.length,
    newCount: newIssues.length,
    persistentCount: persistentIssues.length,
    resolvedIssues,
    newIssues,
    persistentIssues,
    schemaDrift
  });
});

// ---- Before / After comparison of the database state and health score ----
const findingKey = f => `${f.title}|${f.databaseObject}`;

function diffSchemas(beforeTables = [], afterTables = []) {
  const changes = [];
  const beforeMap = new Map(beforeTables.map(t => [t.name, t]));
  const afterMap = new Map(afterTables.map(t => [t.name, t]));

  for (const t of afterTables) {
    if (!beforeMap.has(t.name)) changes.push({ type: 'TABLE_ADDED', table: t.name, detail: `New table "${t.name}" with ${t.columns.length} columns` });
  }
  for (const t of beforeTables) {
    if (!afterMap.has(t.name)) changes.push({ type: 'TABLE_REMOVED', table: t.name, detail: `Table "${t.name}" no longer exists` });
  }
  for (const after of afterTables) {
    const before = beforeMap.get(after.name);
    if (!before) continue;
    const afterCols = (after.columns || []).map(c => (typeof c === 'string' ? c : c.name));
    const afterIdx = (after.indexes || []).map(i => (typeof i === 'string' ? i : i.name));
    for (const c of afterCols) if (!before.columns.includes(c)) changes.push({ type: 'COLUMN_ADDED', table: after.name, detail: `Column "${c}" added to "${after.name}"` });
    for (const c of before.columns) if (!afterCols.includes(c)) changes.push({ type: 'COLUMN_REMOVED', table: after.name, detail: `Column "${c}" removed from "${after.name}"` });
    for (const i of afterIdx) if (!before.indexes.includes(i)) changes.push({ type: 'INDEX_ADDED', table: after.name, detail: `Index "${i}" created on "${after.name}"` });
    for (const i of before.indexes) if (!afterIdx.includes(i)) changes.push({ type: 'INDEX_REMOVED', table: after.name, detail: `Index "${i}" dropped from "${after.name}"` });
  }
  return changes;
}

router.get('/projects/:id/before-after', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const latest = store.getReviews(projectId)[0];
  const snapshots = store.getSnapshots(projectId);

  if (!latest || snapshots.length === 0) {
    res.json({ success: true, available: false, message: 'Run a review first - the first scan is saved as the "Initial scan" snapshot.' });
    return;
  }

  // "Current" is the live state of the latest review (not a stored snapshot)
  const current = {
    ...store.buildBaseline(latest),
    id: 'current',
    label: 'Current state',
    kind: 'CURRENT',
    capturedAt: new Date().toISOString()
  };

  const find = id => (id === 'current' ? current : snapshots.find(sn => sn.id === id));
  const from = find(req.query.from) || snapshots[0];
  const to = find(req.query.to) || current;

  const fromOpen = (from.findings || []).filter(isOpenFinding);
  const toOpen = (to.findings || []).filter(isOpenFinding);
  const toOpenKeys = new Set(toOpen.map(findingKey));
  const fromKeys = new Set((from.findings || []).map(findingKey));

  const resolved = fromOpen.filter(f => !toOpenKeys.has(findingKey(f)));
  const remaining = fromOpen.filter(f => toOpenKeys.has(findingKey(f)));
  const introduced = toOpen.filter(f => !fromKeys.has(findingKey(f)));

  const fromCats = from.healthScore?.categories || {};
  const toCats = to.healthScore?.categories || {};
  const categories = Array.from(new Set([...Object.keys(fromCats), ...Object.keys(toCats)])).map(name => ({
    name,
    before: fromCats[name] ?? 0,
    after: toCats[name] ?? 0,
    delta: (toCats[name] ?? 0) - (fromCats[name] ?? 0)
  }));

  const bScore = from.healthScore?.overall ?? 0;
  const aScore = to.healthScore?.overall ?? 0;
  const bySeverity = list => ({
    CRITICAL: list.filter(f => f.severity === 'CRITICAL').length,
    HIGH: list.filter(f => f.severity === 'HIGH').length,
    MEDIUM: list.filter(f => f.severity === 'MEDIUM').length,
    LOW: list.filter(f => f.severity === 'LOW').length
  });

  const fromTime = new Date(from.capturedAt).getTime();
  const toTime = to.id === 'current' ? Date.now() + 1000 : new Date(to.capturedAt).getTime();
  const appliedChanges = store
    .getAuditLogs(projectId, store.getDatabaseKey(projectId))
    .filter(l => {
      const t = new Date(l.timestamp).getTime();
      return l.sqlExecuted && t > fromTime - 1 && t <= toTime;
    })
    .map(l => ({ id: l.id, action: l.action, target: l.targetObject, sql: l.sqlExecuted, timestamp: l.timestamp, result: l.result }))
    .reverse();

  const summary = sn => ({
    id: sn.id,
    label: sn.label,
    kind: sn.kind,
    capturedAt: sn.capturedAt,
    score: sn.healthScore?.overall ?? 0,
    grade: sn.healthScore?.grade,
    openFindings: (sn.findings || []).filter(isOpenFinding).length
  });

  res.json({
    success: true,
    available: true,
    snapshots: [...snapshots.map(summary), summary(current)],
    fromId: from.id,
    toId: to.id,
    before: { ...summary(from), bySeverity: bySeverity(fromOpen), tables: from.tables.length },
    after: { ...summary(to), bySeverity: bySeverity(toOpen), tables: to.tables.length },
    scoreDelta: aScore - bScore,
    improvementPercent: bScore > 0 ? Math.round(((aScore - bScore) / bScore) * 1000) / 10 : 0,
    categories,
    resolvedFindings: resolved,
    remainingFindings: remaining,
    newFindings: introduced,
    schemaChanges: diffSchemas(from.tables, to.tables),
    appliedChanges
  });
});

// Use the current state as the new "before" baseline
router.post('/projects/:id/baseline/reset', authenticate, requireProjectOwner, (req, res) => {
  const baseline = store.setBaselineFromLatest(req.params.id);
  if (!baseline) {
    res.status(400).json({ success: false, error: { code: 'NO_REVIEW', message: 'Run a review first.' } });
    return;
  }
  res.json({ success: true, message: 'Current state saved as the new baseline.' });
});

export default router;
