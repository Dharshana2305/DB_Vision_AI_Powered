import { Router } from 'express';
import { store } from '../db/store.js';
import { authenticate, requireProjectOwner } from '../middleware/auth.js';

const router = Router();

// Generate professional printable HTML report (Protected with Ownership Check)
router.get('/projects/:id/report/html', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const project = store.getProjectById(projectId, req.user.id);
  if (!project) {
    res.status(404).send('Project not found');
    return;
  }

  const reviews = store.getReviews(projectId);
  const latestReview = reviews[0];

  if (!latestReview) {
    res.status(400).send('No review available for this project. Please run an automated review first.');
    return;
  }

  const score = latestReview.healthScore;
  const findings = latestReview.findings;
  const schema = latestReview.schemaSnapshot;
  const recommendations = store.getRecommendations(projectId);

  const categories = score?.categories || {
    security: 100,
    performance: 100,
    schemaDesign: 100,
    dataQuality: 100,
    maintainability: 100
  };

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Database Audit & Review Report - ${project.name}</title>
  <style>
    @media print {
      body { font-size: 11pt; color: #000; background: #fff; }
      .page-break { page-break-before: always; }
      .no-print { display: none; }
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      line-height: 1.6;
      color: #0f172a;
      background: #f8fafc;
      margin: 0;
      padding: 36px;
    }
    .container {
      max-width: 960px;
      margin: 0 auto;
      background: #fff;
      padding: 44px;
      border-radius: 8px;
      border: 1px solid #e2e8f0;
    }
    .header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 20px;
      margin-bottom: 28px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .title { font-size: 24px; font-weight: 700; color: #0f172a; margin: 0 0 6px 0; letter-spacing: -0.02em; }
    .subtitle { color: #64748b; font-size: 13px; margin: 2px 0; }
    .badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .badge-critical { background: #fee2e2; color: #991b1b; }
    .badge-high { background: #ffedd5; color: #9a3412; }
    .badge-medium { background: #fef9c3; color: #854d0e; }
    .badge-low { background: #f1f5f9; color: #475569; }
    .score-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 20px;
      margin-bottom: 28px;
      display: flex;
      align-items: center;
      gap: 24px;
    }
    .score-circle {
      width: 90px;
      height: 90px;
      border-radius: 8px;
      background: #0f172a;
      color: #fff;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      font-size: 30px;
      font-weight: 700;
      flex-shrink: 0;
    }
    .score-circle span { font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.8; }
    .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; width: 100%; }
    .grid-item { background: #fff; padding: 10px 12px; border-radius: 4px; border: 1px solid #e2e8f0; }
    .grid-label { font-size: 11px; color: #64748b; margin-bottom: 4px; text-transform: uppercase; letter-spacing: 0.04em; }
    .grid-value { font-size: 16px; font-weight: 700; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; margin-bottom: 24px; font-size: 13px; }
    th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #e2e8f0; }
    th { background: #f8fafc; font-weight: 600; color: #334155; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; background: #f1f5f9; padding: 2px 5px; border-radius: 3px; font-size: 12px; color: #0f172a; }
    .print-btn {
      background: #0f172a;
      color: #fff;
      border: none;
      padding: 8px 16px;
      border-radius: 4px;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
    }
    h3 { font-size: 16px; font-weight: 700; color: #0f172a; margin: 24px 0 12px 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="no-print" style="margin-bottom: 16px; display: flex; justify-content: flex-end;">
      <button class="print-btn" onclick="window.print()">Print / Export PDF</button>
    </div>

    <div class="header">
      <div>
        <h1 class="title">Database Audit & Review Report</h1>
        <p class="subtitle">Workspace: <strong>${project.name}</strong> &bull; Database: <strong>${schema?.databaseName || 'Target'} (${(schema?.databaseType || 'SQL').toUpperCase()})</strong></p>
        <p class="subtitle">Generated: ${new Date().toISOString().slice(0, 10)} &bull; Engine: ${score?.scoringVersion || 'v2.2-evidence-based'}</p>
      </div>
      <div style="text-align: right;">
        <span class="badge" style="background:#e2e8f0; color:#0f172a;">Evidence Verified</span>
      </div>
    </div>

    <div class="score-card">
      <div class="score-circle">
        ${score.overall}
        <span>/ 100</span>
      </div>
      <div class="grid">
        <div class="grid-item">
          <div class="grid-label">Security</div>
          <div class="grid-value">${categories.security}/100</div>
        </div>
        <div class="grid-item">
          <div class="grid-label">Performance</div>
          <div class="grid-value">${categories.performance}/100</div>
        </div>
        <div class="grid-item">
          <div class="grid-label">Schema Design</div>
          <div class="grid-value">${categories.schemaDesign ?? categories.structure ?? 100}/100</div>
        </div>
        <div class="grid-item">
          <div class="grid-label">Data Quality</div>
          <div class="grid-value">${categories.dataQuality}/100</div>
        </div>
        <div class="grid-item">
          <div class="grid-label">Maintainability</div>
          <div class="grid-value">${categories.maintainability}/100</div>
        </div>
      </div>
    </div>

    <h3>Executive Evaluation</h3>
    <p style="color: #475569; font-size: 13px;">${score.explanation || 'Complete multi-dimensional analysis with zero ungrounded penalties.'}</p>

    <h3>Table Inventory</h3>
    <table>
      <thead>
        <tr>
          <th>Table / Collection</th>
          <th>Type</th>
          <th>Estimated Rows</th>
          <th>Columns</th>
          <th>Primary Key</th>
          <th>Foreign Keys</th>
        </tr>
      </thead>
      <tbody>
        ${(schema?.tables || []).map(t => `
          <tr>
            <td><strong>${t.name}</strong></td>
            <td>${t.type || 'TABLE'}</td>
            <td>${t.rowCount ?? 'N/A'}</td>
            <td>${t.columns?.length || 0}</td>
            <td><code>${(t.primaryKey || []).join(', ') || 'None'}</code></td>
            <td>${t.foreignKeys?.length || 0}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>

    <div class="page-break"></div>

    <h3>Detailed Findings (${findings.length} Issues Identified)</h3>
    <table>
      <thead>
        <tr>
          <th>ID</th>
          <th>Severity</th>
          <th>Category</th>
          <th>Target Object</th>
          <th>Description & Guidance</th>
        </tr>
      </thead>
      <tbody>
        ${findings.map(f => `
          <tr>
            <td><code>${f.id}</code></td>
            <td><span class="badge badge-${(f.severity || 'low').toLowerCase()}">${f.severity}</span></td>
            <td>${f.category}</td>
            <td><code>${f.databaseObject}</code></td>
            <td>
              <strong>${f.title}</strong><br>
              <span style="color: #475569;">${f.description}</span><br>
              <em style="color: #2563eb;">Recommendation: ${f.recommendation}</em>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>

    <h3>Actionable Recommendations & Rollbacks</h3>
    <table>
      <thead>
        <tr>
          <th>Recommendation</th>
          <th>Risk</th>
          <th>Proposed Operation</th>
          <th>Rollback Operation</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        ${recommendations.map(r => `
          <tr>
            <td><strong>${r.title}</strong><br><small style="color:#64748b;">${r.why}</small></td>
            <td><span class="badge" style="background:#f1f5f9; color:#475569;">${r.risk}</span></td>
            <td><code>${r.proposedOperation}</code></td>
            <td><code>${r.rollbackOperation}</code></td>
            <td><strong>${r.status}</strong></td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html');
  res.send(html);
});

// JSON Export (Protected with Ownership Check)
router.get('/projects/:id/report/export/json', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const project = store.getProjectById(projectId, req.user.id);
  const reviews = store.getReviews(projectId);
  const recommendations = store.getRecommendations(projectId);
  const auditLogs = store.getAuditLogs(projectId);

  // Strip sensitive fields
  const safeProject = project ? {
    ...project,
    connectionConfig: project.connectionConfig ? {
      ...project.connectionConfig,
      password: undefined
    } : undefined
  } : undefined;

  res.setHeader('Content-Disposition', `attachment; filename="${project?.name || 'database'}-audit-report.json"`);
  res.json({ success: true, project: safeProject, latestReview: reviews[0], allReviews: reviews, recommendations, auditLogs });
});

// CSV Export of Findings (Protected with Ownership Check)
router.get('/projects/:id/report/export/csv', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const findings = store.getFindings(projectId);

  const headers = ['Finding ID', 'Title', 'Severity', 'Category', 'Database Object', 'Confidence', 'Risk', 'Description', 'Recommendation', 'Suggested Fix'];
  const rows = findings.map(f => [
    `"${f.id}"`,
    `"${(f.title || '').replace(/"/g, '""')}"`,
    `"${f.severity}"`,
    `"${f.category}"`,
    `"${f.databaseObject}"`,
    `"${f.confidence || 0}%"`,
    `"${f.risk || 'LOW'}"`,
    `"${(f.description || '').replace(/"/g, '""')}"`,
    `"${(f.recommendation || '').replace(/"/g, '""')}"`,
    `"${(f.suggestedFix || '').replace(/"/g, '""')}"`
  ]);

  const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="database-findings.csv"');
  res.send(csvContent);
});

// SQL Migration Script Export of all proposed fixes (Protected with Ownership Check)
router.get('/projects/:id/report/export/sql', authenticate, requireProjectOwner, (req, res) => {
  const projectId = req.params.id;
  const recommendations = store.getRecommendations(projectId);

  const header = `-- =======================================================
-- AI POWERED DATABASE REVIEWER: AUTOMATED REMEDIATION SCRIPT
-- Generated for Project: ${projectId}
-- Timestamp: ${new Date().toISOString()}
-- =======================================================\n\n`;

  const body = recommendations
    .filter(r => r.proposedOperation && !r.proposedOperation.startsWith('--'))
    .map(r => `-- Finding: ${r.title}\n-- Risk: ${r.risk}\n${r.proposedOperation}\n`)
    .join('\n');

  res.setHeader('Content-Type', 'application/sql');
  res.setHeader('Content-Disposition', 'attachment; filename="remediation-script.sql"');
  res.send(header + body);
});

export default router;
