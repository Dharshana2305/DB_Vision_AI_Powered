import { gradeLetter } from '../utils/grade.js';
import React from 'react';
import {
  Search,
  CheckCircle2,
  AlertTriangle,
  Activity,
  ArrowRight,
  ShieldCheck
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';

export const ReviewPage = ({
  onNavigateToTab,
  onTriggerReview,
  reviewing
}) => {
  const { activeProject, latestReview } = useProject();

  const score = latestReview?.healthScore;
  const findings = latestReview?.findings || [];
  const criticalFindings = findings.filter(f => f.severity === 'CRITICAL');

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-5 shadow-xs">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wider">
            <span>Audit Engine</span>
            <span className="text-slate-300">/</span>
            <span className="text-slate-700">Multi-Dimensional Analysis</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-1">Database Schema Audit</h1>
          <p className="text-xs text-slate-500 mt-1 max-w-xl leading-relaxed">
            Deterministic rule engine analyzing security vulnerabilities, indexing deficits, normal form compliance (1NF–3NF), and relationship integrity.
          </p>
        </div>

        <button
          onClick={onTriggerReview}
          disabled={reviewing || !activeProject?.connectionConfig}
          className="px-4 py-2 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-xs"
        >
          <Search className={`w-3.5 h-3.5 ${reviewing ? 'animate-spin' : ''}`} />
          <span>{reviewing ? 'Executing Audit...' : 'Execute Comprehensive Review'}</span>
        </button>
      </div>

      {!activeProject?.connectionConfig && (
        <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between gap-3">
          <span>No database is attached to this workspace yet. Connect or upload one before running a review.</span>
          <button type="button" onClick={() => onNavigateToTab?.('connection')} className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer shrink-0">Connect Database</button>
        </div>
      )}

      {/* Execution Status */}
      {reviewing && (
        <div className="p-4 rounded-lg bg-white border border-slate-200 space-y-3 shadow-xs">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">Audit in progress</span>
            <span className="font-mono text-slate-500 text-[11px]">Running AST rules & schema checks...</span>
          </div>
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-slate-900 rounded-full w-2/3 animate-pulse"></div>
          </div>
        </div>
      )}

      {/* Latest Review Results */}
      {latestReview ? (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <span className="text-[11px] font-mono text-slate-400 uppercase">Review Run: {latestReview.id}</span>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">Audit Summary</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Conducted on {new Date(latestReview.createdAt).toLocaleString()} &bull; Database: {latestReview.schemaSnapshot?.databaseName}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-xs text-slate-500">Health Rating</div>
                  <div className="text-2xl font-bold font-mono text-slate-900">{score?.overall}/100</div>
                </div>
                <div className="w-12 h-12 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-lg text-slate-900 font-mono">
                  {gradeLetter(score?.grade)}
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-700 mt-4 leading-relaxed bg-slate-50 p-3.5 rounded-md border border-slate-200">
              {latestReview.summary}
            </p>

            {/* Quick Navigation Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div
                onClick={() => onNavigateToTab('health')}
                className="p-4 rounded-lg bg-slate-50 border border-slate-200 hover:border-slate-300 cursor-pointer transition-colors"
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Health Dimensions</span>
                  <Activity className="w-4 h-4 text-slate-700" />
                </div>
                <div className="text-lg font-bold text-slate-900 mt-2 font-mono">5 Dimensions</div>
                <div className="text-xs text-blue-600 mt-1 flex items-center gap-1 font-medium">
                  Inspect score breakdown <ArrowRight className="w-3 h-3" />
                </div>
              </div>

              <div
                onClick={() => onNavigateToTab('findings')}
                className="p-4 rounded-lg bg-slate-50 border border-slate-200 hover:border-slate-300 cursor-pointer transition-colors"
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Total Vulnerabilities</span>
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                </div>
                <div className="text-lg font-bold text-slate-900 mt-2 font-mono">
                  {findings.length} Findings ({criticalFindings.length} Critical)
                </div>
                <div className="text-xs text-blue-600 mt-1 flex items-center gap-1 font-medium">
                  View full findings list <ArrowRight className="w-3 h-3" />
                </div>
              </div>

              <div
                onClick={() => onNavigateToTab('recommendations')}
                className="p-4 rounded-lg bg-slate-50 border border-slate-200 hover:border-slate-300 cursor-pointer transition-colors"
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Approval Center</span>
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                </div>
                <div className="text-lg font-bold text-slate-900 mt-2 font-mono">Actionable Fixes</div>
                <div className="text-xs text-blue-600 mt-1 flex items-center gap-1 font-medium">
                  Review & approve changes <ArrowRight className="w-3 h-3" />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-12 text-center bg-white border border-slate-200 rounded-lg">
          <CheckCircle2 className="w-8 h-8 text-slate-400 mx-auto mb-2 opacity-60" />
          <h3 className="text-sm font-bold text-slate-800">No Review Performed Yet</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
            Click &quot;Execute Comprehensive Review&quot; above to initiate an automated audit across your schema.
          </p>
        </div>
      )}
    </div>
  );
};

export default ReviewPage;
