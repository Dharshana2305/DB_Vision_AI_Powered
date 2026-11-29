import React, { useState, useEffect, useCallback } from 'react';
import {
  GitCompare,
  TrendingUp,
  TrendingDown,
  Minus,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Layers,
  ArrowLeftRight,
  FileDiff,
  Loader2
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';
import { SeverityBadge } from '../components/SeverityBadge.jsx';

export const HistoryComparePage = () => {
  const { activeProject, refreshReviewData, refreshSchema } = useProject();
  const [reviews, setReviews] = useState([]);
  const [r1Id, setR1Id] = useState('');
  const [r2Id, setR2Id] = useState('');
  const [comparison, setComparison] = useState(null);
  const [loading, setLoading] = useState(false);
  const [triggeringReview, setTriggeringReview] = useState(false);
  const [errorNotice, setErrorNotice] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');

  const fetchReviewsList = useCallback(async () => {
    if (!activeProject) return;
    try {
      const res = await api.getReviews(activeProject.id);
      const list = res.reviews || [];
      setReviews(list);

      if (list.length >= 2) {
        setR1Id(list[1].id);
        setR2Id(list[0].id);
      } else if (list.length === 1) {
        setR1Id(list[0].id);
        setR2Id(list[0].id);
      } else {
        setR1Id('');
        setR2Id('');
      }
    } catch (err) {
      console.error('Failed to load reviews list:', err);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    fetchReviewsList();
  }, [fetchReviewsList]);

  useEffect(() => {
    if (!activeProject || !r1Id || !r2Id) {
      setComparison(null);
      return;
    }

    setLoading(true);
    setErrorNotice(null);
    api.compareReviews(activeProject.id, r1Id, r2Id)
      .then(res => {
        const comp = res.comparison || {
          targetScore: res.newerReview?.overallScore ?? 0,
          baseScore: res.olderReview?.overallScore ?? 0,
          scoreDelta: res.scoreDelta ?? 0,
          categoryDeltas: res.categoryDeltas || {},
          resolvedFindings: res.resolvedIssues || [],
          newFindings: res.newIssues || [],
          persistentFindings: res.persistentIssues || [],
          schemaDrift: res.schemaDrift || {
            hasChanges: false,
            addedTables: [],
            removedTables: [],
            modifiedTables: [],
            totalTablesDelta: 0,
            totalColumnsDelta: 0,
            totalIndexesDelta: 0
          }
        };
        setComparison(comp);
      })
      .catch(err => {
        console.error('Comparison error:', err);
        setErrorNotice(err.message || 'Unable to compute review comparison.');
      })
      .finally(() => setLoading(false));
  }, [activeProject?.id, r1Id, r2Id]);

  const handleRunNewReview = async () => {
    if (!activeProject || triggeringReview) return;
    setTriggeringReview(true);
    setErrorNotice(null);
    try {
      await api.runReview(activeProject.id);
      await refreshReviewData();
      await refreshSchema();
      await fetchReviewsList();
    } catch (err) {
      console.error('Failed to run review:', err);
      setErrorNotice(err.message || 'Review execution failed.');
    } finally {
      setTriggeringReview(false);
    }
  };

  const handleSwapVersions = () => {
    const temp = r1Id;
    setR1Id(r2Id);
    setR2Id(temp);
  };

  const getReviewLabel = (r, idx) => {
    const verNumber = reviews.length - idx;
    const timeStr = new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date(r.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `V${verNumber} • ${dateStr} ${timeStr} • Score: ${r.healthScore?.overall || 0}/100`;
  };

  if (reviews.length === 0) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-4 shadow-xs">
          <div className="w-12 h-12 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 mx-auto">
            <GitCompare className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">No Review Runs Recorded Yet</h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto mt-1 leading-relaxed">
              Trigger an audit review to begin recording version snapshots, tracking health progression, and detecting schema drift.
            </p>
          </div>
          <button
            onClick={handleRunNewReview}
            disabled={triggeringReview}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs transition-all shadow-xs cursor-pointer disabled:opacity-50"
          >
            {triggeringReview ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Running Audit Review...</span>
              </>
            ) : (
              <span>Run Initial Audit Review</span>
            )}
          </button>
        </div>
      </div>
    );
  }

  const drift = comparison?.schemaDrift;
  const resolvedFindings = comparison?.resolvedFindings || [];
  const newFindings = comparison?.newFindings || [];
  const persistentFindings = comparison?.persistentFindings || [];

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wider">
            <GitCompare className="w-3.5 h-3.5" />
            Audit History &amp; Drift Comparison
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-1">Review Version Diff &amp; Schema Drift</h1>
          <p className="text-xs text-slate-500 mt-1">
            Compare snapshots to track health score progression (+/-), verified vulnerability fixes, and DDL schema changes.
          </p>
        </div>

        <button
          onClick={handleRunNewReview}
          disabled={triggeringReview}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs transition-all shadow-xs disabled:opacity-50 shrink-0 cursor-pointer"
        >
          {triggeringReview ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Analyzing New Audit...</span>
            </>
          ) : (
            <>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Run Fresh Review</span>
            </>
          )}
        </button>
      </div>

      {errorNotice && (
        <div className="p-3.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <span>{errorNotice}</span>
        </div>
      )}

      {/* Version Selectors Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">
              Base Snapshot (Older)
            </label>
            <select
              value={r1Id}
              onChange={e => setR1Id(e.target.value)}
              className="w-full sm:w-64 bg-white border border-slate-300 text-xs text-slate-800 px-3 py-1.5 rounded-md focus:outline-none focus:border-slate-500 font-mono"
            >
              {reviews.map((r, idx) => (
                <option key={r.id} value={r.id}>
                  {getReviewLabel(r, idx)}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleSwapVersions}
            title="Swap base and target versions"
            className="sm:mt-5 p-2 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">
              Target Comparison (Newer)
            </label>
            <select
              value={r2Id}
              onChange={e => setR2Id(e.target.value)}
              className="w-full sm:w-64 bg-white border border-slate-300 text-xs text-slate-800 px-3 py-1.5 rounded-md focus:outline-none focus:border-slate-500 font-mono"
            >
              {reviews.map((r, idx) => (
                <option key={r.id} value={r.id}>
                  {getReviewLabel(r, idx)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="text-xs text-slate-500 font-mono">
          Total Audits: <strong className="text-slate-800">{reviews.length}</strong>
        </div>
      </div>

      {loading ? (
        <div className="p-16 text-center text-slate-500 text-xs flex flex-col items-center justify-center gap-3 bg-white border border-slate-200 rounded-lg shadow-xs">
          <Loader2 className="w-6 h-6 animate-spin text-slate-700" />
          <span>Computing structural drift and finding resolutions...</span>
        </div>
      ) : comparison ? (
        <div className="space-y-6">
          {/* Main Score Progression Card */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div>
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
                  Overall Health Score Progression
                </span>
                <div className="flex items-baseline gap-3 mt-1.5">
                  <span className="text-3xl font-extrabold text-slate-900 font-mono">
                    {comparison.targetScore}
                    <span className="text-sm font-normal text-slate-400"> / 100</span>
                  </span>
                  <span className="text-xs text-slate-500 font-mono">
                    (Base was {comparison.baseScore}/100)
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                {comparison.scoreDelta > 0 ? (
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono font-bold text-sm">
                    <TrendingUp className="w-4 h-4" />
                    <span>+{comparison.scoreDelta} Points (Improved)</span>
                  </div>
                ) : comparison.scoreDelta < 0 ? (
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-mono font-bold text-sm">
                    <TrendingDown className="w-4 h-4" />
                    <span>{comparison.scoreDelta} Points (Regression)</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 font-mono font-bold text-sm">
                    <Minus className="w-4 h-4" />
                    <span>0 Points (Maintained)</span>
                  </div>
                )}
              </div>
            </div>

            {/* Category Score Delta Bars */}
            {comparison.categoryDeltas && Object.keys(comparison.categoryDeltas).length > 0 && (
              <div className="mt-5 pt-4 border-t border-slate-100">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-2.5">
                  Score Deltas by Dimension
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {Object.entries(comparison.categoryDeltas).map(([cat, delta]) => (
                    <div key={cat} className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-center">
                      <span className="text-[10px] text-slate-600 uppercase font-semibold block truncate">
                        {cat}
                      </span>
                      <div className={`text-xs font-mono font-bold mt-1 ${
                        delta > 0 ? 'text-emerald-700' : delta < 0 ? 'text-rose-700' : 'text-slate-600'
                      }`}>
                        {delta > 0 ? `+${delta}` : delta} pts
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Quick Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div
              onClick={() => setActiveTab('resolved')}
              className={`p-4 rounded-lg bg-white border transition-all cursor-pointer shadow-xs ${
                activeTab === 'resolved' ? 'border-emerald-500 ring-1 ring-emerald-500' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Resolved Fixes</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-bold font-mono text-emerald-700 mt-2">
                {resolvedFindings.length}
              </div>
              <span className="text-[11px] text-slate-500 mt-1 block">Verified &amp; mitigated</span>
            </div>

            <div
              onClick={() => setActiveTab('new')}
              className={`p-4 rounded-lg bg-white border transition-all cursor-pointer shadow-xs ${
                activeTab === 'new' ? 'border-amber-500 ring-1 ring-amber-500' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>New Findings</span>
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-2xl font-bold font-mono text-amber-700 mt-2">
                {newFindings.length}
              </div>
              <span className="text-[11px] text-slate-500 mt-1 block">Potential regressions</span>
            </div>

            <div
              onClick={() => setActiveTab('persistent')}
              className={`p-4 rounded-lg bg-white border transition-all cursor-pointer shadow-xs ${
                activeTab === 'persistent' ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Persistent Issues</span>
                <Layers className="w-4 h-4 text-slate-700" />
              </div>
              <div className="text-2xl font-bold font-mono text-slate-900 mt-2">
                {persistentFindings.length}
              </div>
              <span className="text-[11px] text-slate-500 mt-1 block">Awaiting remediation</span>
            </div>

            <div
              onClick={() => setActiveTab('drift')}
              className={`p-4 rounded-lg bg-white border transition-all cursor-pointer shadow-xs ${
                activeTab === 'drift' ? 'border-purple-500 ring-1 ring-purple-500' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Schema Drift</span>
                <FileDiff className="w-4 h-4 text-purple-600" />
              </div>
              <div className="text-2xl font-bold font-mono text-purple-700 mt-2">
                {drift?.hasChanges ? 'Detected' : 'Identical'}
              </div>
              <span className="text-[11px] text-slate-500 mt-1 block">DDL &amp; Index changes</span>
            </div>
          </div>

          {/* Content Sub-view */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
            {activeTab === 'resolved' && (
              <div className="space-y-3">
                <h3 className="font-bold text-slate-900 text-sm">Resolved Vulnerabilities ({resolvedFindings.length})</h3>
                {resolvedFindings.length === 0 ? (
                  <p className="text-xs text-slate-400">No issues resolved between these two review versions.</p>
                ) : (
                  resolvedFindings.map((f, i) => (
                    <div key={i} className="p-3 rounded-md bg-emerald-50/50 border border-emerald-200 text-xs">
                      <div className="flex items-center gap-2">
                        <SeverityBadge severity={f.severity} size="sm" />
                        <span className="font-bold text-slate-900">{f.title}</span>
                        <span className="font-mono text-slate-500">[{f.databaseObject}]</span>
                      </div>
                      <p className="text-slate-600 mt-1">{f.description}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'new' && (
              <div className="space-y-3">
                <h3 className="font-bold text-slate-900 text-sm">New Findings / Regressions ({newFindings.length})</h3>
                {newFindings.length === 0 ? (
                  <p className="text-xs text-slate-400">No new flaws or regressions detected between these snapshots.</p>
                ) : (
                  newFindings.map((f, i) => (
                    <div key={i} className="p-3 rounded-md bg-amber-50/50 border border-amber-200 text-xs">
                      <div className="flex items-center gap-2">
                        <SeverityBadge severity={f.severity} size="sm" />
                        <span className="font-bold text-slate-900">{f.title}</span>
                        <span className="font-mono text-slate-500">[{f.databaseObject}]</span>
                      </div>
                      <p className="text-slate-600 mt-1">{f.description}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'persistent' && (
              <div className="space-y-3">
                <h3 className="font-bold text-slate-900 text-sm">Persistent Issues ({persistentFindings.length})</h3>
                {persistentFindings.length === 0 ? (
                  <p className="text-xs text-slate-400">No persistent issues remain between these snapshots.</p>
                ) : (
                  persistentFindings.slice(0, 10).map((f, i) => (
                    <div key={i} className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs">
                      <div className="flex items-center gap-2">
                        <SeverityBadge severity={f.severity} size="sm" />
                        <span className="font-bold text-slate-900">{f.title}</span>
                        <span className="font-mono text-slate-500">[{f.databaseObject}]</span>
                      </div>
                      <p className="text-slate-600 mt-1">{f.description}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {(activeTab === 'overview' || activeTab === 'drift') && (
              <div className="space-y-3">
                <h3 className="font-bold text-slate-900 text-sm">Schema DDL Drift Summary</h3>
                <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1.5 font-mono">
                  <div>Added Tables: {(drift?.addedTables || []).length > 0 ? drift.addedTables.join(', ') : 'None'}</div>
                  <div>Removed Tables: {(drift?.removedTables || []).length > 0 ? drift.removedTables.join(', ') : 'None'}</div>
                  <div>Modified Tables: {(drift?.modifiedTables || []).length > 0 ? drift.modifiedTables.join(', ') : 'None'}</div>
                  <div className="pt-1 text-slate-500 font-sans">
                    {drift?.hasChanges ? 'Schema structure changed between these two audits.' : 'Schema structure is strictly identical across both snapshots.'}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default HistoryComparePage;
