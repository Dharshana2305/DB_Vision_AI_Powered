import { gradeLetter } from '../utils/grade.js';
import React from 'react';
import {
  Activity,
  AlertTriangle,
  Database,
  ArrowRight,
  Search,
  Sparkles,
  GitGraph,
  ShieldAlert,
  CheckCircle2
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { SeverityBadge } from '../components/SeverityBadge.jsx';

export const DashboardPage = ({
  onNavigateToTab,
  onTriggerReview,
  reviewing
}) => {
  const { activeProject, schema, latestReview, recommendations } = useProject();

  const score = latestReview?.healthScore;
  const findings = latestReview?.findings || [];
  const criticalCount = findings.filter(f => f.severity === 'CRITICAL').length;
  const pendingApprovals = recommendations?.filter(r => r.status === 'PENDING').length || 0;

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Workspace Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Workspace</span>
            <span className="text-slate-300">/</span>
            <span className="font-mono text-slate-700 uppercase font-semibold">{activeProject?.databaseType || 'SQL'}</span>
            {activeProject?.connectionStatus === 'CONNECTED' ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 text-[11px] ml-2 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" /> Connected
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-700 text-[11px] ml-2 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" /> Disconnected
              </span>
            )}
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-1">{activeProject?.name || 'Workspace Overview'}</h1>
          <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
            {activeProject?.description || 'Automated database schema quality, security, and architectural review.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            id="btn-trigger-review"
            onClick={onTriggerReview}
            disabled={reviewing || activeProject?.connectionStatus !== 'CONNECTED'}
            className="flex items-center gap-2 px-3.5 py-2 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors shadow-xs cursor-pointer"
          >
            <Search className={`w-3.5 h-3.5 ${reviewing ? 'animate-spin' : ''}`} />
            <span>{reviewing ? 'Auditing Schema...' : 'Run Audit Review'}</span>
          </button>
          <button
            onClick={() => onNavigateToTab('chat')}
            className="flex items-center gap-2 px-3.5 py-2 rounded-md bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors border border-slate-200 cursor-pointer shadow-xs"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            <span>AI Copilot</span>
          </button>
        </div>
      </div>

      {/* Disconnected Notice */}
      {activeProject && activeProject.connectionStatus !== 'CONNECTED' && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <div>
              <span className="font-semibold text-amber-900">Database connection required</span>
              <p className="text-[11px] text-amber-800/80 mt-0.5">
                Connect a file (.sql, .db, .sqlite) or live database instance to audit schema health and detect security flaws.
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigateToTab('connection')}
            className="px-3 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs shrink-0 transition-colors cursor-pointer"
          >
            Connect Database
          </button>
        </div>
      )}

      {/* Primary KPI Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          id="stat-health-score"
          title="Overall Health Score"
          value={score ? `${score.overall}/100` : '--'}
          subtitle={score ? `Grade: ${gradeLetter(score.grade)}` : 'Audit pending'}
          icon={<Activity className="w-4 h-4 text-slate-700" />}
          onClick={() => onNavigateToTab('health')}
        />

        <StatCard
          id="stat-critical-findings"
          title="Critical Findings"
          value={criticalCount}
          subtitle={criticalCount > 0 ? 'Requires immediate remediation' : 'No critical issues'}
          icon={<ShieldAlert className="w-4 h-4 text-rose-600" />}
          onClick={() => onNavigateToTab('findings')}
        />

        <StatCard
          id="stat-tables-count"
          title="Schema Objects"
          value={schema ? schema.tables?.length || 0 : '--'}
          subtitle={schema ? `${schema.summary?.totalColumns || 0} columns, ${schema.summary?.totalEstimatedRows || 0} rows` : 'No schema indexed'}
          icon={<Database className="w-4 h-4 text-slate-700" />}
          onClick={() => onNavigateToTab('erdiagram')}
        />

        <StatCard
          id="stat-pending-approvals"
          title="Remediations Pending"
          value={pendingApprovals}
          subtitle={pendingApprovals > 0 ? 'Awaiting engineer validation' : 'All recommendations applied'}
          icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
          onClick={() => onNavigateToTab('recommendations')}
        />
      </div>

      {/* Middle Section: Category Breakdown & Database Profile */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Category Health Breakdown */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Evidence-Based Health Dimensions</h3>
              <p className="text-xs text-slate-500">Rigorous 5-category evaluation engine ({score?.scoringVersion || 'v2.2-evidence-based'})</p>
            </div>
            <button
              onClick={() => onNavigateToTab('health')}
              className="text-xs text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1 transition-colors"
            >
              Full Details <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {score ? (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {Object.entries(score.categories || {}).map(([catKey, val]) => {
                  const numVal = Number(val);
                  const color =
                    numVal >= 85 ? 'text-emerald-700' : numVal >= 70 ? 'text-amber-700' : 'text-rose-700';
                  const bgBar =
                    numVal >= 85 ? 'bg-emerald-500' : numVal >= 70 ? 'bg-amber-500' : 'bg-rose-500';

                  const label = catKey === 'schemaDesign'
                    ? 'Schema Design'
                    : catKey === 'dataQuality'
                    ? 'Data Quality'
                    : catKey.replace(/([A-Z])/g, ' $1');

                  return (
                    <div key={catKey} className="p-3 rounded-md bg-slate-50 border border-slate-200">
                      <div className="flex items-center justify-between text-xs mb-2">
                        <span className="text-slate-700 capitalize font-medium">
                          {label}
                        </span>
                        <span className={`font-mono font-bold tabular-nums ${color}`}>{numVal}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full ${bgBar}`} style={{ width: `${numVal}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {score.explanation && (
                <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed mt-2">
                  <span className="font-bold text-slate-900">Diagnosis Summary: </span>
                  {score.explanation}
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-10 text-slate-400 text-xs">
              Execute an audit review to generate multi-dimensional health analysis.
            </div>
          )}
        </div>

        {/* Database Profile */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4 shadow-xs">
          <div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-sm">Database Profile</h3>
              <span className="text-xs font-mono text-slate-500 uppercase font-semibold">
                {activeProject?.databaseType || 'SQL'}
              </span>
            </div>

            <div className="mt-3.5 space-y-2 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Database Name</span>
                <span className="text-slate-900 font-mono font-medium truncate max-w-[160px]">
                  {schema?.databaseName || activeProject?.connectionConfig?.name || activeProject?.connectionConfig?.database || 'Not Connected'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Status</span>
                <span className="font-mono text-slate-900 font-medium">
                  {activeProject?.connectionStatus === 'CONNECTED' ? 'Online' : 'Disconnected'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Tables</span>
                <span className="text-slate-900 font-mono tabular-nums font-semibold">{schema?.tables?.length || 0}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Total Indexes</span>
                <span className="text-slate-900 font-mono tabular-nums font-semibold">{schema?.summary?.totalIndexes || 0}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-500">Foreign Keys</span>
                <span className="text-slate-900 font-mono tabular-nums font-semibold">{schema?.summary?.totalForeignKeys || 0}</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <button
              onClick={() => onNavigateToTab('connection')}
              className="w-full py-1.5 px-3 rounded-md bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 text-slate-600" />
              <span>{activeProject?.connectionStatus === 'CONNECTED' ? 'Manage Connection' : 'Connect Database'}</span>
            </button>
            <button
              onClick={() => onNavigateToTab('erdiagram')}
              className="w-full py-1.5 px-3 rounded-md bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 border border-slate-200 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <GitGraph className="w-3.5 h-3.5 text-slate-500" />
              <span>Interactive ERD</span>
            </button>
          </div>
        </div>
      </div>

      {/* Prioritized Audit Findings */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-bold text-slate-900 text-sm">Prioritized Audit Findings</h3>
            <p className="text-xs text-slate-500">Critical and high severity flaws identified in schema</p>
          </div>
          <button
            onClick={() => onNavigateToTab('findings')}
            className="text-xs text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1 transition-colors"
          >
            View All ({findings.length}) <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {findings.length === 0 ? (
          <div className="text-center py-8">
            <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto mb-2 opacity-80" />
            <p className="text-xs font-bold text-slate-900">Clean Schema Verification</p>
            <p className="text-xs text-slate-500 mt-0.5">No critical security or performance flaws detected.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {findings.slice(0, 4).map(f => (
              <div
                key={f.id}
                onClick={() => onNavigateToTab('findings')}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 px-2 rounded cursor-pointer transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <SeverityBadge severity={f.severity} size="sm" />
                    <span className="font-semibold text-slate-900 text-xs">{f.title}</span>
                    <span className="text-[11px] font-mono text-slate-500">[{f.databaseObject}]</span>
                  </div>
                  <p className="text-xs text-slate-500 truncate">{f.description}</p>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <span className="text-[11px] text-slate-500 font-mono capitalize">{f.category}</span>
                  <span className="text-xs text-blue-600 font-semibold flex items-center gap-1">
                    Details <ArrowRight className="w-3 h-3" />
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default DashboardPage;
