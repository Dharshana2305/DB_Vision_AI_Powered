import { gradeLetter } from '../utils/grade.js';
import React, { useState } from 'react';
import { FileText, Download, Printer, FileCode, Database, AlertTriangle } from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';
import { SeverityBadge } from '../components/SeverityBadge.jsx';

export const ReportsPage = () => {
  const { activeProject, latestReview, recommendations } = useProject();
  const [downloading, setDownloading] = useState(null);
  const [error, setError] = useState(null);

  if (!activeProject || !latestReview) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="p-12 text-center text-slate-500 space-y-3 bg-white border border-slate-200 rounded-lg shadow-xs">
          <FileText className="w-12 h-12 mx-auto text-slate-400" />
          <h3 className="text-base font-bold text-slate-800">No Review Report Available</h3>
          <p className="text-xs">Execute a database review first to compile the comprehensive evaluation report.</p>
        </div>
      </div>
    );
  }

  const run = async (key, fn) => {
    setDownloading(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err.message || 'Download failed.');
    } finally {
      setDownloading(null);
    }
  };

  const score = latestReview.healthScore || { overall: 0, grade: 'N/A', categories: {} };
  const findings = latestReview.findings || [];
  const snapshot = latestReview.schemaSnapshot || { databaseName: activeProject.name, tables: [] };
  const recs = recommendations || [];
  const btn =
    'px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50';

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4 print:hidden">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Reports &amp; Exports</h1>
          <p className="text-xs text-slate-500 mt-0.5">Formal audit document for compliance and production readiness.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => window.print()} className={btn}>
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            <span>Print / PDF</span>
          </button>
          <button type="button" disabled={downloading === 'json'} onClick={() => run('json', () => api.exportReport(activeProject.id, 'json'))} className={btn}>
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>JSON</span>
          </button>
          <button type="button" disabled={downloading === 'csv'} onClick={() => run('csv', () => api.exportReport(activeProject.id, 'csv'))} className={btn}>
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>CSV</span>
          </button>
          {activeProject.databaseType === 'sqlite' && (
            <button type="button" disabled={downloading === 'db'} onClick={() => run('db', () => api.downloadDatabaseFile(activeProject.id))} className={btn}>
              <Database className="w-3.5 h-3.5 text-slate-500" />
              <span>Database (.db)</span>
            </button>
          )}
          <button
            type="button"
            disabled={downloading === 'sql'}
            onClick={() => run('sql', () => api.downloadMigrationScript(activeProject.id))}
            className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileCode className="w-3.5 h-3.5" />
            <span>Migration (.sql)</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2 print:hidden">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-8 shadow-xs print:border-none print:p-0 print:shadow-none">
        <div className="border-b border-slate-200 pb-6">
          <div className="flex justify-between items-start gap-4">
            <div>
              <span className="text-xs uppercase font-mono tracking-widest text-slate-500 font-bold">DB Vision &bull; Audit Dossier</span>
              <h2 className="text-2xl font-bold text-slate-900 mt-1">Architectural Assessment &amp; Quality Audit</h2>
              <p className="text-xs text-slate-500 mt-1">
                Target: <span className="font-mono text-slate-900 font-bold">{snapshot.databaseName}</span> ({String(activeProject.databaseType || '').toUpperCase()})
              </p>
            </div>
            <div className="text-right shrink-0">
              <div className="text-3xl font-extrabold font-mono text-slate-900">{score.overall}/100</div>
              <div className="text-xs text-slate-500 font-mono">Grade: <span className="font-bold text-slate-900">{gradeLetter(score.grade)}</span></div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-slate-500 font-mono">
            <span>Audit Date: {new Date(latestReview.createdAt).toLocaleDateString()}</span>
            <span>Review ID: {latestReview.id}</span>
            <span>Tables: {snapshot.tables?.length || 0}</span>
            <span>Findings: {findings.length}</span>
          </div>
        </div>

        <section className="space-y-2">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-800">1. Executive Summary</h3>
          <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 p-4 rounded-md border border-slate-200">{latestReview.summary}</p>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-800">2. Health Category Breakdown</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {Object.entries(score.categories || {}).map(([k, v]) => (
              <div key={k} className="p-3 rounded-md bg-slate-50 border border-slate-200">
                <span className="text-[11px] text-slate-500 block">{k}</span>
                <span className="text-base font-bold font-mono text-slate-900 mt-0.5 block">{v}/100</span>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-800">3. Findings</h3>
          <div className="space-y-3">
            {findings.map((f, i) => (
              <div key={f.id} className="p-4 rounded-md bg-white border border-slate-200 text-xs space-y-2 break-inside-avoid">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-slate-400 font-mono">#{i + 1}</span>
                    <span className="font-bold text-slate-900 truncate">{f.title}</span>
                    <span className="font-mono text-[11px] text-slate-500">[{f.databaseObject}]</span>
                    {['APPLIED', 'ACKNOWLEDGED'].includes(f.status) && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">{f.status === 'APPLIED' ? 'FIXED' : 'REVIEWED'}</span>
                    )}
                  </div>
                  <SeverityBadge severity={f.severity} size="sm" />
                </div>
                <p className="text-slate-700 leading-relaxed">{f.description}</p>
                {f.whyItMatters && <div className="text-[11px] text-slate-500"><strong>Impact: </strong>{f.whyItMatters}</div>}
                {f.recommendation && <div className="text-[11px] text-slate-800 font-medium"><strong>Remediation: </strong>{f.recommendation}</div>}
                {f.suggestedFix && (
                  <pre className="p-2.5 rounded bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">{f.suggestedFix}</pre>
                )}
              </div>
            ))}
            {findings.length === 0 && <p className="text-xs text-slate-500">No findings were recorded.</p>}
          </div>
        </section>

        <section className="space-y-2 border-t border-slate-200 pt-6">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-800">4. Migration Plan Summary</h3>
          <p className="text-xs text-slate-600">
            {recs.length} recommendations: {recs.filter(r => r.status === 'APPLIED').length} applied, {recs.filter(r => ['PENDING', 'FAILED', 'ROLLED_BACK'].includes(r.status)).length} awaiting action, {recs.filter(r => r.status === 'ACKNOWLEDGED').length} reviewed manually.
          </p>
        </section>
      </div>
    </div>
  );
};

export default ReportsPage;
