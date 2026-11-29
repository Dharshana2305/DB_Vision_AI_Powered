import { SecurityScanner } from './SecurityScanner.js';
import { PerformanceAnalyzer } from './PerformanceAnalyzer.js';
import { DesignAnalyzer } from './DesignAnalyzer.js';
import { QualityAnalyzer } from './QualityAnalyzer.js';
import { MaintainabilityAnalyzer } from './MaintainabilityAnalyzer.js';
import { HealthScorer } from './HealthScorer.js';
import { store } from '../db/store.js';

export class ReviewEngine {
  /**
   * Executes full review run against connected database adapter.
   */
  static async runReview(
    projectId,
    adapter,
    maxProfileRows = 500,
    options = {}
  ) {
    const checks = [];

    // 1. Extract complete schema metadata
    let schema;
    try {
      schema = await adapter.extractSchema();
      // DB Vision's own policy table is bookkeeping, not part of the audited design
      schema.tables = schema.tables.filter(t => t.name !== '_schema_governance');
      checks.push({
        id: 'CHK-SCHEMA-EXTRACT',
        name: 'Schema Metadata Extraction',
        category: 'structure',
        status: 'Passed',
        details: `Extracted ${schema.tables.length} tables, ${schema.summary.totalColumns} columns, and ${schema.summary.totalForeignKeys} foreign keys.`
      });
    } catch (err) {
      checks.push({
        id: 'CHK-SCHEMA-EXTRACT',
        name: 'Schema Metadata Extraction',
        category: 'structure',
        status: 'Failed',
        details: `Schema extraction failed: ${err.message}`
      });
      throw err;
    }

    // 2. Safe Data Profiling
    const tableProfiles = {};
    const capabilities = adapter.getCapabilities ? adapter.getCapabilities() : {};

    if (capabilities.supportsDataProfiling !== false) {
      for (const table of schema.tables) {
        try {
          const profile = await adapter.profileTable(table.name, maxProfileRows);
          tableProfiles[table.name] = profile;

          for (const col of table.columns) {
            const nullCount = profile.nullCounts?.[col.name] ?? 0;
            const totalRows = profile.totalRows || 1;
            col.nullCount = nullCount;
            col.nullPercentage = Math.round((nullCount / totalRows) * 100);
            col.distinctCount = profile.distinctCounts?.[col.name] ?? 0;
          }
        } catch (err) {
          checks.push({
            id: `CHK-PROFILE-${table.name}`,
            name: `Data Profiling (${table.name})`,
            category: 'quality',
            status: 'Inconclusive',
            reason: `Data profiling could not query table: ${err.message}`
          });
        }
      }
      checks.push({
        id: 'CHK-DATA-PROFILING',
        name: 'Safe Bounded Data Profiling',
        category: 'quality',
        status: 'Passed',
        details: `Profiled ${Object.keys(tableProfiles).length} tables up to ${maxProfileRows} sample rows each.`
      });
    } else {
      checks.push({
        id: 'CHK-DATA-PROFILING',
        name: 'Safe Bounded Data Profiling',
        category: 'quality',
        status: 'Skipped',
        reason: 'Current database adapter does not support live data profiling.'
      });
    }

    // 3. Execution Plan Capability
    if (capabilities.supportsExplainPlan) {
      checks.push({
        id: 'CHK-EXPLAIN-PLAN',
        name: 'Query Execution Plan Support',
        category: 'performance',
        status: 'Passed',
        details: 'Database engine supports EXPLAIN / EXPLAIN QUERY PLAN analysis.'
      });
    } else {
      checks.push({
        id: 'CHK-EXPLAIN-PLAN',
        name: 'Query Execution Plan Support',
        category: 'performance',
        status: 'Skipped',
        reason: 'Adapter or engine does not expose automated execution plan inspection.'
      });
    }

    // 4. Run Analyzers
    const securityFindings = SecurityScanner.scan(schema);
    checks.push({
      id: 'CHK-SECURITY-SCAN',
      name: 'Security & PII Scanner',
      category: 'security',
      status: securityFindings.some(f => f.severity === 'CRITICAL' || f.severity === 'HIGH') ? 'Failed' : 'Passed',
      details: `Generated ${securityFindings.length} security observations.`
    });

    const performanceFindings = PerformanceAnalyzer.analyze(schema);
    checks.push({
      id: 'CHK-PERFORMANCE-SCAN',
      name: 'Performance & Indexing Analyzer',
      category: 'performance',
      status: performanceFindings.some(f => f.severity === 'CRITICAL' || f.severity === 'HIGH') ? 'Failed' : 'Passed',
      details: `Generated ${performanceFindings.length} performance findings.`
    });

    const designFindings = DesignAnalyzer.analyze(schema);
    checks.push({
      id: 'CHK-DESIGN-SCAN',
      name: 'Schema Design & Normalization Analyzer',
      category: 'structure',
      status: designFindings.some(f => f.severity === 'CRITICAL') ? 'Failed' : 'Passed',
      details: `Generated ${designFindings.length} schema design observations.`
    });

    const qualityFindings = QualityAnalyzer.analyze(schema, tableProfiles);
    checks.push({
      id: 'CHK-QUALITY-SCAN',
      name: 'Data Quality & Format Analyzer',
      category: 'quality',
      status: qualityFindings.some(f => f.severity === 'HIGH') ? 'Failed' : 'Passed',
      details: `Generated ${qualityFindings.length} data quality findings.`
    });

    const maintainabilityFindings = MaintainabilityAnalyzer.analyze(schema);
    checks.push({
      id: 'CHK-MAINT-SCAN',
      name: 'Maintainability & Convention Analyzer',
      category: 'maintainability',
      status: 'Passed',
      details: `Generated ${maintainabilityFindings.length} maintainability observations.`
    });

    const allFindings = [
      ...securityFindings,
      ...performanceFindings,
      ...designFindings,
      ...qualityFindings,
      ...maintainabilityFindings
    ];

    const severityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };
    allFindings.sort((a, b) => (severityOrder[a.severity] ?? 5) - (severityOrder[b.severity] ?? 5));

    // Finding ids are made unique per project so that fixes in one workspace can never
    // change findings or recommendations that belong to another workspace.
    allFindings.forEach(f => {
      if (!f.id.startsWith(`${projectId}-`)) f.id = `${projectId}-${f.id}`;
    });

    // Detect remediations that already exist in the live database (e.g. the suggested index,
    // view or column is present) so applied fixes do not reappear as open issues after a re-scan.
    let existingViews = [];
    try {
      existingViews = adapter.listViews ? await adapter.listViews() : [];
    } catch {
      existingViews = [];
    }
    ReviewEngine.markAlreadyRemediated(allFindings, schema, existingViews);

    // The scan reflects the real database state: a fixed problem simply no longer appears.
    // Only human decisions (reviewed / rejected / dismissed) are carried over to the new scan.
    const priorReviews = store.getReviews(projectId);
    if (priorReviews.length > 0) {
      const decisions = new Map();
      for (const f of priorReviews[0].findings || []) {
        if (['ACKNOWLEDGED', 'REJECTED', 'DISMISSED'].includes(f.status)) decisions.set(f.id, f);
      }
      allFindings.forEach(f => {
        const prior = decisions.get(f.id);
        if (prior) {
          f.status = prior.status;
          if (prior.notes) f.notes = prior.notes;
        }
      });
    }

    // Retrieve previous review score for comparison
    const previousReviews = store.getReviews(projectId);
    const previousScore = previousReviews.length > 0 ? previousReviews[0].healthScore : null;

    // 5. Calculate Evidence-Based Health Score
    const healthScore = HealthScorer.calculate(allFindings, {
      checks,
      previousScore
    });

    // 6. Build structured recommendations
    const recommendations = ReviewEngine.buildRecommendations(projectId, allFindings);

    const reviewId = `REV-${Date.now()}`;
    const review = {
      id: reviewId,
      projectId,
      createdAt: new Date().toISOString(),
      healthScore,
      findings: allFindings,
      checks,
      summary: `Evidence-based review completed across ${schema.summary.totalTables} tables (${schema.summary.totalColumns} columns, ${schema.summary.totalEstimatedRows} total rows). Discovered ${allFindings.length} findings (${allFindings.filter(f => f.severity === 'CRITICAL').length} critical).`,
      databaseType: adapter.type,
      schemaSnapshot: schema
    };

    return { review, recommendations };
  }

  /**
   * Marks findings as APPLIED when every statement of their suggested fix is already satisfied
   * by the live schema (index/view/table exists, column added, duplicate index dropped).
   */
  static markAlreadyRemediated(findings, schema, views = []) {
    const indexNames = new Set((schema.tables || []).flatMap(t => (t.indexes || []).map(i => i.name)));
    const tables = new Map((schema.tables || []).map(t => [t.name, t]));
    const viewNames = new Set(views);
    const clean = v => String(v || '').replace(/[\"`]/g, '').trim();

    for (const f of findings) {
      if (f.status !== 'OPEN' || !f.suggestedFix) continue;
      const sql = f.suggestedFix.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('--')).join('\n');
      const stmts = sql.split(';').map(x => x.trim()).filter(Boolean);
      if (stmts.length === 0) continue;

      const satisfied = stmts.every(st => {
        let m;
        if ((m = st.match(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/i))) return indexNames.has(clean(m[1]));
        if ((m = st.match(/^CREATE\s+VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/i))) return viewNames.has(clean(m[1]));
        if ((m = st.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/i))) return tables.has(clean(m[1]));
        if ((m = st.match(/^ALTER\s+TABLE\s+([^\s]+)\s+ADD\s+COLUMN\s+([^\s]+)/i))) {
          return (tables.get(clean(m[1]))?.columns || []).some(c => c.name === clean(m[2]));
        }
        if ((m = st.match(/^DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?([^\s]+)/i))) return !indexNames.has(clean(m[1]));
        if (/^UPDATE\b/i.test(st)) return true;
        return false;
      });

      if (satisfied) {
        f.status = 'APPLIED';
        f.autoDetected = true;
      }
    }
    return findings;
  }

  static buildRecommendations(projectId, findings) {
    return (findings || []).map(f => {
      let rollbackOp = f.rollbackSql;
      if (!rollbackOp && f.suggestedFix) {
        const matchIdx = f.suggestedFix.match(/CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?"?([^"\s]+)"?/i);
        if (matchIdx) {
          rollbackOp = `DROP INDEX IF EXISTS "${matchIdx[1]}";`;
        }
        const matchView = f.suggestedFix.match(/CREATE VIEW (?:IF NOT EXISTS )?"?([^"\s]+)"?/i);
        if (matchView) {
          rollbackOp = `DROP VIEW IF EXISTS "${matchView[1]}";`;
        }
        const matchTable = f.suggestedFix.match(/CREATE TABLE (?:IF NOT EXISTS )?"?([^"\s(]+)"?/i);
        if (matchTable) {
          rollbackOp = `DROP TABLE IF EXISTS "${matchTable[1]}";`;
        }
        const cleanFix = f.suggestedFix.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
        const matchCol = cleanFix.match(/ALTER TABLE "?([^"\s]+)"? ADD COLUMN "?([^"\s]+)"?/i);
        if (matchCol && !matchTable) {
          const idx = `DROP INDEX IF EXISTS "idx_${matchCol[1]}_${matchCol[2]}";\n`;
          rollbackOp = (/CREATE UNIQUE INDEX/i.test(cleanFix) ? idx : '') + `ALTER TABLE "${matchCol[1]}" DROP COLUMN "${matchCol[2]}";`;
        }
      }

      return {
        id: `REC-${f.id}`,
        projectId,
        findingId: f.id,
        title: f.title,
        problem: f.description,
        recommendation: f.recommendation,
        why: f.whyItMatters,
        expectedImpact: f.expectedImpact,
        risk: f.risk || 'LOW',
        safetyChecks: {
          potentialLocks: f.category === 'performance' ? 'Brief shared lock during index creation' : 'Minimal table lock depending on row count',
          dependencies: [f.table],
          affectedObjects: [f.databaseObject],
          potentialDataLoss: false,
          rollbackAvailable: Boolean(rollbackOp)
        },
        proposedOperation: f.suggestedFix,
        rollbackOperation: rollbackOp,
        status: ['APPLIED', 'ACKNOWLEDGED', 'REJECTED'].includes(f.status) ? f.status : 'PENDING'
      };
    });
  }
}
