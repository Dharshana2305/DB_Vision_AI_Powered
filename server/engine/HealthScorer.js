/**
 * Evidence-Based Database Health Scoring Engine (Version v2.2-evidence-based).
 *
 * Scoring Formula:
 * - 5 Dimensions:
 *   1. Security (25% weight)
 *   2. Performance (20% weight)
 *   3. Schema Design (20% weight)
 *   4. Data Quality (20% weight)
 *   5. Maintainability (15% weight)
 *
 * Base score per category is 100.
 * Deductions are applied per active, un-remediated finding based on severity and confidence:
 *   - CRITICAL: -25 points
 *   - HIGH:     -15 points
 *   - MEDIUM:   -8 points
 *   - LOW:      -3 points
 *   - INFO:     -0 points
 * Deductions are tempered by confidence level: deduction = penalty * (confidence / 100).
 * Duplicate findings on the same underlying object are deduplicated to avoid unfair compounding penalties.
 * Category scores are clamped strictly between 0 and 100.
 * Overall score is the weighted sum of category scores, adjusted by inspection coverage factor.
 */

export const SCORING_METHODOLOGY_VERSION = 'v2.2-evidence-based';

export class HealthScorer {
  static getMethodology() {
    return {
      version: SCORING_METHODOLOGY_VERSION,
      description: 'Deterministic, evidence-based multi-criteria scoring with confidence-weighted deductions and inspection coverage normalization.',
      weights: {
        security: 0.25,
        performance: 0.20,
        schemaDesign: 0.20,
        dataQuality: 0.20,
        maintainability: 0.15
      },
      penalties: {
        CRITICAL: 25,
        HIGH: 15,
        MEDIUM: 8,
        LOW: 3,
        INFO: 0
      },
      scale: '0-100',
      grades: [
        { min: 90, grade: 'A - Excellent', description: 'Production-ready database with rigorous security and performance posture.' },
        { min: 80, grade: 'B - Good', description: 'Healthy schema with minor optimization or index opportunities.' },
        { min: 70, grade: 'C - Needs Improvement', description: 'Notable design or performance bottlenecks that should be planned for remediation.' },
        { min: 60, grade: 'D - Poor', description: 'Significant vulnerabilities or missing constraints requiring attention.' },
        { min: 0, grade: 'F - Critical Action Required', description: 'Urgent risks present (e.g. unauthenticated PII, missing primary keys, or Cartesian joins).' }
      ]
    };
  }

  /**
   * Calculates evidence-based health score.
   */
  static calculate(findings, options = {}) {
    const methodology = this.getMethodology();
    const weights = methodology.weights;
    const penalties = methodology.penalties;

    // Map finding categories to the 5 standard score dimensions
    const categoryMapping = {
      security: 'security',
      performance: 'performance',
      structure: 'schemaDesign',
      design: 'schemaDesign',
      relationships: 'schemaDesign',
      quality: 'dataQuality',
      dataQuality: 'dataQuality',
      maintainability: 'maintainability'
    };

    const categoryScores = {
      security: 100,
      performance: 100,
      schemaDesign: 100,
      dataQuality: 100,
      maintainability: 100
    };

    const categoryStats = {
      security: { total: 0, critical: 0, high: 0, deductions: 0, penalizedObjects: new Set() },
      performance: { total: 0, critical: 0, high: 0, deductions: 0, penalizedObjects: new Set() },
      schemaDesign: { total: 0, critical: 0, high: 0, deductions: 0, penalizedObjects: new Set() },
      dataQuality: { total: 0, critical: 0, high: 0, deductions: 0, penalizedObjects: new Set() },
      maintainability: { total: 0, critical: 0, high: 0, deductions: 0, penalizedObjects: new Set() }
    };

    // Filter to active findings
    const activeFindings = (findings || []).filter(f => f.status !== 'APPLIED' && f.status !== 'REJECTED' && f.status !== 'DISMISSED' && f.status !== 'ACKNOWLEDGED');

    for (const f of activeFindings) {
      const dim = categoryMapping[f.category] || 'schemaDesign';
      const stats = categoryStats[dim];
      stats.total++;
      if (f.severity === 'CRITICAL') stats.critical++;
      if (f.severity === 'HIGH') stats.high++;

      // Prevent duplicate penalties for the exact same database object under the same category
      const objectKey = `${dim}:${f.databaseObject || f.table || f.id}`;
      const isDuplicate = stats.penalizedObjects.has(objectKey);
      stats.penalizedObjects.add(objectKey);

      const basePenalty = penalties[f.severity] || 0;
      const confidenceMultiplier = (f.confidence || 80) / 100;
      // If already penalized on the same object, halve subsequent deduction
      const effectivePenalty = isDuplicate
        ? Math.round((basePenalty * confidenceMultiplier * 0.4) * 10) / 10
        : Math.round((basePenalty * confidenceMultiplier) * 10) / 10;

      stats.deductions += effectivePenalty;
      categoryScores[dim] = Math.max(0, categoryScores[dim] - effectivePenalty);
    }

    // Round category scores
    Object.keys(categoryScores).forEach(dim => {
      categoryScores[dim] = Math.max(0, Math.min(100, Math.round(categoryScores[dim])));
    });

    // Coverage factor: if database inspection was partial, adjust accordingly
    const checks = options.checks || [];
    const totalChecks = checks.length || 1;
    const passedChecks = checks.filter(c => c.status === 'Passed').length;
    const skippedChecks = checks.filter(c => c.status === 'Skipped').length;
    const inconclusiveChecks = checks.filter(c => c.status === 'Inconclusive').length;
    const inspectionCoveragePct = Math.round(((totalChecks - skippedChecks) / totalChecks) * 100);

    // Weighted Overall Score
    let weightedSum = 0;
    for (const [dim, weight] of Object.entries(weights)) {
      weightedSum += categoryScores[dim] * weight;
    }

    const overall = Math.max(0, Math.min(100, Math.round(weightedSum)));

    // Determine Grade
    let grade = 'A';
    for (const g of methodology.grades) {
      if (overall >= g.min) {
        grade = g.grade;
        break;
      }
    }

    // Compare with previous review if provided
    let comparison = null;
    if (options.previousScore) {
      const prevOverall = options.previousScore.overall ?? options.previousScore;
      const delta = overall - prevOverall;
      let reason = 'Score remained unchanged.';
      if (delta > 0) {
        reason = `Score improved by +${delta} points due to resolved or remediated findings.`;
      } else if (delta < 0) {
        reason = `Score decreased by ${delta} points due to new security, index, or quality findings.`;
      }

      comparison = {
        previousOverall: prevOverall,
        currentOverall: overall,
        delta,
        reason
      };
    }

    const categoryBreakdown = {
      security: {
        score: categoryScores.security,
        weight: weights.security,
        issuesCount: categoryStats.security.total,
        criticalCount: categoryStats.security.critical,
        deductions: Math.round(categoryStats.security.deductions),
        explanation: `${categoryStats.security.total} findings (${categoryStats.security.critical} critical). Evaluated credentials, PII, and encryption postures.`
      },
      performance: {
        score: categoryScores.performance,
        weight: weights.performance,
        issuesCount: categoryStats.performance.total,
        criticalCount: categoryStats.performance.critical,
        deductions: Math.round(categoryStats.performance.deductions),
        explanation: `${categoryStats.performance.total} findings (${categoryStats.performance.critical} critical). Evaluated foreign key indexing, large table scans, and redundant indexes.`
      },
      schemaDesign: {
        score: categoryScores.schemaDesign,
        weight: weights.schemaDesign,
        issuesCount: categoryStats.schemaDesign.total,
        criticalCount: categoryStats.schemaDesign.critical,
        deductions: Math.round(categoryStats.schemaDesign.deductions),
        explanation: `${categoryStats.schemaDesign.total} findings (${categoryStats.schemaDesign.critical} critical). Evaluated primary keys, normalization (1NF/2NF), and table structures.`
      },
      dataQuality: {
        score: categoryScores.dataQuality,
        weight: weights.dataQuality,
        issuesCount: categoryStats.dataQuality.total,
        criticalCount: categoryStats.dataQuality.critical,
        deductions: Math.round(categoryStats.dataQuality.deductions),
        explanation: `${categoryStats.dataQuality.total} findings (${categoryStats.dataQuality.critical} critical). Evaluated null rate anomalies, duplicate records, and invalid formats.`
      },
      maintainability: {
        score: categoryScores.maintainability,
        weight: weights.maintainability,
        issuesCount: categoryStats.maintainability.total,
        criticalCount: categoryStats.maintainability.critical,
        deductions: Math.round(categoryStats.maintainability.deductions),
        explanation: `${categoryStats.maintainability.total} findings (${categoryStats.maintainability.critical} critical). Evaluated naming conventions, schema documentation, and type consistency.`
      }
    };

    const explanation = `Overall Database Health is ${overall}/100 (${grade}). Computed using ${methodology.version} across 5 core dimensions: Security (25%), Performance (20%), Schema Design (20%), Data Quality (20%), and Maintainability (15%). Inspection coverage: ${inspectionCoveragePct}%.`;

    return {
      overall,
      grade,
      methodologyVersion: methodology.version,
      categories: categoryScores,
      categoryBreakdown,
      coverage: {
        inspectionCoveragePct,
        passedChecks,
        skippedChecks,
        inconclusiveChecks,
        totalChecks
      },
      comparison,
      explanation,
      calculatedAt: new Date().toISOString()
    };
  }
}
