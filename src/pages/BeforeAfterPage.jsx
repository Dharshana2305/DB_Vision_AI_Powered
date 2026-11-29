import { gradeLetter } from '../utils/grade.js';
import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Minus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  GitCompareArrows,
  Terminal
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';
import { SeverityBadge } from '../components/SeverityBadge.jsx';

const scoreColor = n => (n >= 80 ? 'text-emerald-700' : n >= 60 ? 'text-amber-700' : 'text-rose-700');
const barColor = n => (n >= 80 ? 'bg-emerald-500' : n >= 60 ? 'bg-amber-500' : 'bg-rose-500');

const Delta = ({ value, suffix = '' }) => {
  if (value > 0) return <span className="text-emerald-700 inline-flex items-center gap-1 font-bold"><TrendingUp className="w-4 h-4" />+{value}{suffix}</span>;
  if (value < 0) return <span className="text-rose-700 inline-flex items-center gap-1 font-bold"><TrendingDown className="w-4 h-4" />{value}{suffix}</span>;
  return <span className="text-slate-500 inline-flex items-center gap-1 font-bold"><Minus className="w-4 h-4" />0{suffix}</span>;
};

export const BeforeAfterPage = ({ onNavigateToTab }) => {
  const { activeProject, refreshReviewData, refreshSchema, refreshProjects, fixSummary, setFixSummary } = useProject();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('current');

  const load = useCallback(async (from = fromId, to = toId) => {
    if (!activeProject?.id) return;
    setLoading(true);
    try {
      const res = await api.getBeforeAfter(activeProject.id, from || undefined, to || undefined);
      setData(res);
      if (res.available) {
        setFromId(res.fromId);
        setToId(res.toId);
      }
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeProject?.id, fromId, toId]);

  useEffect(() => {
    setData(null);
    setFromId('');
    setToId('current');
    load('', 'current');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id]);

  const rescan = async () => {
    setBusy('rescan');
    setNotice(null);
    setError(null);
    try {
      const res = await api.triggerReview(activeProject.id);
      await refreshReviewData();
      await refreshSchema();
      await load(fromId, 'current');
      setNotice(`Re-scan complete: current health score is ${res.review.healthScore.overall}/100.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const fmt = iso => new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const optionText = sn =>
    sn.id === 'current'
      ? `Current state (live) — score ${sn.score}, ${sn.openFindings} open`
      : `${fmt(sn.capturedAt)} — ${sn.label} (score ${sn.score}, ${sn.openFindings} open)`;

  if (!activeProject) {
    return <div className="p-8 text-center text-xs text-slate-500">Select a workspace first.</div>;
  }

  const btn = 'px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50';

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <GitCompareArrows className="w-5 h-5 text-slate-700" />
            Before vs After Fixes
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Pick any saved date and time and compare it with another saved state or the live database.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={rescan} disabled={busy || activeProject.connectionStatus !== 'CONNECTED'} className={btn}>
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'rescan' ? 'animate-spin' : ''}`} />
            {busy === 'rescan' ? 'Re-scanning...' : 'Re-scan & verify'}
          </button>
        </div>
      </div>

      {fixSummary && fixSummary.project?.id === activeProject.id && (
        <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="font-bold text-sm">
              Fixed copy "{activeProject.name}" created from "{fixSummary.originalName}" - the original was not changed.
            </div>
            <button type="button" onClick={() => setFixSummary(null)} className="text-[11px] underline shrink-0 cursor-pointer">Dismiss</button>
          </div>
          <div>
            Health score {fixSummary.before.score} → <strong>{fixSummary.after.score}</strong> &bull; open findings {fixSummary.before.openFindings} → <strong>{fixSummary.after.openFindings}</strong>
          </div>
          <div>
            {fixSummary.results.applied.length} fix(es) executed, {fixSummary.results.recorded.length} advisory item(s) recorded as policy in <span className="font-mono">_schema_governance</span>
            {fixSummary.results.failed.length > 0 ? `, ${fixSummary.results.failed.length} could not be applied` : ''}.
          </div>
          {fixSummary.results.failed.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 text-rose-800">
              {fixSummary.results.failed.slice(0, 8).map(f => <li key={f.id}><strong>{f.title}:</strong> {f.error}</li>)}
            </ul>
          )}
          {fixSummary.copyWarnings?.length > 0 && (
            <details><summary className="cursor-pointer">Copy warnings ({fixSummary.copyWarnings.length})</summary>
              <ul className="list-disc pl-5 mt-1 text-amber-800">{fixSummary.copyWarnings.slice(0, 10).map((w, i) => <li key={i}>{w}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      {error && <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs">{error}</div>}
      {notice && <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{notice}</div>}

      {data?.available && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-end">
          <label className="block text-xs">
            <span className="block font-semibold text-slate-700 mb-1">Compare from (before)</span>
            <select
              value={fromId}
              onChange={e => { setFromId(e.target.value); load(e.target.value, toId); }}
              className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 text-xs focus:outline-none focus:border-slate-500"
            >
              {data.snapshots.filter(sn => sn.id !== 'current').map(sn => (
                <option key={sn.id} value={sn.id}>{optionText(sn)}</option>
              ))}
            </select>
          </label>
          <ArrowRight className="w-5 h-5 text-slate-400 hidden md:block mb-2" />
          <label className="block text-xs">
            <span className="block font-semibold text-slate-700 mb-1">Compare to (after)</span>
            <select
              value={toId}
              onChange={e => { setToId(e.target.value); load(fromId, e.target.value); }}
              className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 text-xs focus:outline-none focus:border-slate-500"
            >
              {data.snapshots.map(sn => (
                <option key={sn.id} value={sn.id}>{optionText(sn)}</option>
              ))}
            </select>
          </label>
          <p className="md:col-span-3 text-[11px] text-slate-500">
            A snapshot is saved automatically every time the database is scanned, a fix is applied, rolled back or reviewed. {data.snapshots.length - 1} saved state(s).
          </p>
        </div>
      )}

      {loading && !data && <div className="p-8 text-center text-xs text-slate-500">Loading comparison...</div>}

      {data && !data.available && (
        <div className="p-10 text-center bg-white border border-slate-200 rounded-lg space-y-3">
          <GitCompareArrows className="w-10 h-10 mx-auto text-slate-400" />
          <p className="text-xs text-slate-600">{data.message}</p>
          <button type="button" onClick={() => onNavigateToTab?.('review')} className="px-3.5 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold cursor-pointer">
            Go to Audit & Review
          </button>
        </div>
      )}

      {data?.available && (
        <>
          {/* Score comparison */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-6 text-center">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">{data.before.label}</div>
                <div className={`text-5xl font-extrabold font-mono mt-1 ${scoreColor(data.before.score)}`}>{data.before.score}</div>
                <div className="text-xs text-slate-500 mt-1">Grade {gradeLetter(data.before.grade)} &bull; {data.before.openFindings} open findings</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{fmt(data.before.capturedAt)}</div>
              </div>
              <div className="flex flex-col items-center gap-1">
                <ArrowRight className="w-6 h-6 text-slate-400" />
                <div className="text-sm"><Delta value={data.scoreDelta} suffix=" pts" /></div>
                {data.before.score > 0 && <div className="text-[11px] text-slate-500">{data.improvementPercent > 0 ? '+' : ''}{data.improvementPercent}%</div>}
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">{data.after.label}</div>
                <div className={`text-5xl font-extrabold font-mono mt-1 ${scoreColor(data.after.score)}`}>{data.after.score}</div>
                <div className="text-xs text-slate-500 mt-1">Grade {gradeLetter(data.after.grade)} &bull; {data.after.openFindings} open findings</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{data.after.id === 'current' ? 'Live now' : fmt(data.after.capturedAt)}</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 mt-6 text-xs">
              <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-center">
                <div className="text-xl font-bold font-mono text-emerald-700">{data.resolvedFindings.length}</div>
                <div className="text-emerald-800">Resolved</div>
              </div>
              <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-center">
                <div className="text-xl font-bold font-mono text-amber-700">{data.remainingFindings.length}</div>
                <div className="text-amber-800">Still open</div>
              </div>
              <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-center">
                <div className="text-xl font-bold font-mono text-rose-700">{data.newFindings.length}</div>
                <div className="text-rose-800">New</div>
              </div>
            </div>
          </div>

          {/* Category comparison */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Health score by category</h2>
            <div className="space-y-3">
              {data.categories.map(c => (
                <div key={c.name} className="grid grid-cols-[110px_1fr_70px] items-center gap-3 text-xs">
                  <span className="text-slate-700 capitalize font-medium">{c.name}</span>
                  <div className="space-y-1">
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-slate-400" style={{ width: `${c.before}%` }} /></div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden"><div className={`h-full ${barColor(c.after)}`} style={{ width: `${c.after}%` }} /></div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-slate-500">{c.before} → {c.after}</div>
                    <Delta value={c.delta} />
                  </div>
                </div>
              ))}
              <div className="flex items-center gap-4 text-[11px] text-slate-500 pt-1">
                <span className="flex items-center gap-1.5"><span className="w-3 h-2 bg-slate-400 rounded-sm" />Before</span>
                <span className="flex items-center gap-1.5"><span className="w-3 h-2 bg-emerald-500 rounded-sm" />After</span>
              </div>
            </div>
          </div>

          {/* Findings movement */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Resolved ({data.resolvedFindings.length})
              </h2>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {data.resolvedFindings.length === 0 && <p className="text-xs text-slate-500">No findings resolved yet. Apply fixes in the Findings or Approval Center.</p>}
                {data.resolvedFindings.map(f => (
                  <div key={f.id} className="p-2.5 rounded bg-emerald-50/50 border border-emerald-100 text-xs flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="font-semibold text-slate-800 truncate">{f.title}</div><div className="font-mono text-[11px] text-slate-500 truncate">{f.databaseObject}</div></div>
                    <SeverityBadge severity={f.severity} size="sm" />
                  </div>
                ))}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
                <AlertTriangle className="w-4 h-4 text-amber-600" /> Still open ({data.remainingFindings.length + data.newFindings.length})
              </h2>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {data.remainingFindings.length + data.newFindings.length === 0 && <p className="text-xs text-slate-500">Nothing left open. 🎉</p>}
                {[...data.remainingFindings, ...data.newFindings].map(f => (
                  <div key={f.id} className="p-2.5 rounded bg-slate-50 border border-slate-200 text-xs flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="font-semibold text-slate-800 truncate">{f.title}{data.newFindings.includes(f) ? ' (new)' : ''}</div><div className="font-mono text-[11px] text-slate-500 truncate">{f.databaseObject}</div></div>
                    <SeverityBadge severity={f.severity} size="sm" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Schema changes */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Database structure changes ({data.schemaChanges.length})</h2>
            {data.schemaChanges.length === 0 ? (
              <p className="text-xs text-slate-500">The structure is identical in both states.</p>
            ) : (
              <ul className="space-y-1.5 text-xs font-mono max-h-64 overflow-y-auto">
                {data.schemaChanges.map((c, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${c.type.endsWith('ADDED') ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                      {c.type.endsWith('ADDED') ? '+' : '−'}
                    </span>
                    <span className="text-slate-700">{c.detail}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Applied SQL */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
              <Terminal className="w-4 h-4 text-slate-600" /> Changes executed on the database ({data.appliedChanges.length})
            </h2>
            {data.appliedChanges.length === 0 ? (
              <p className="text-xs text-slate-500">No SQL was executed between the two selected states.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {data.appliedChanges.map(c => (
                  <div key={c.id} className="rounded border border-slate-200 overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-50 text-[11px] flex items-center justify-between text-slate-600">
                      <span className="font-semibold">{c.action.replace(/_/g, ' ')} &bull; {c.target}</span>
                      <span className="font-mono">{new Date(c.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <pre className="px-3 py-2 bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">{c.sql}</pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default BeforeAfterPage;
