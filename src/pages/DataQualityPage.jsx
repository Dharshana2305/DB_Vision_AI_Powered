import React, { useState } from 'react';
import {
  CheckCircle,
  AlertTriangle,
  Database,
  RotateCw,
  Sparkles,
  Play,
  Key,
  ShieldCheck
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';

export const DataQualityPage = () => {
  const { activeProject, schema, latestReview, refreshSchema, refreshReviewData } = useProject();
  const [selectedTable, setSelectedTable] = useState('');
  const [search, setSearch] = useState('');
  const [profiling, setProfiling] = useState(false);
  const [profilingMessage, setProfilingMessage] = useState(null);
  const [profilingError, setProfilingError] = useState(null);

  const tables = schema?.tables || [];
  const currentTable = tables.find(t => t.name === selectedTable) || tables[0];
  const qualityFindings = (latestReview?.findings || []).filter(f => f.category === 'quality' || f.category === 'dataQuality');

  const handleProfileTable = async (tableName) => {
    if (!activeProject || profiling) return;
    setProfiling(true);
    setProfilingError(null);
    setProfilingMessage(null);
    try {
      const res = await api.profileTable(activeProject.id, tableName, 500);
      setProfilingMessage(res.message || 'Profiling completed successfully!');
      await refreshSchema();
      await refreshReviewData();
      setTimeout(() => setProfilingMessage(null), 5000);
    } catch (err) {
      setProfilingError(err.message || 'Profiling execution failed');
    } finally {
      setProfiling(false);
    }
  };

  if (!schema || tables.length === 0) {
    return (
      <div className="p-12 text-center text-slate-500 space-y-4 max-w-lg mx-auto bg-white border border-slate-200 rounded-lg m-6">
        <div className="w-12 h-12 rounded-lg bg-slate-100 flex items-center justify-center mx-auto text-slate-600">
          <Database className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900">No Database Connected</h3>
        <p className="text-xs text-slate-500">
          Connect your workspace to a database (.sql, .db, .sqlite, .sqlite3, or live server) to run automated null-ratio, cardinality, and PII profiling.
        </p>
      </div>
    );
  }

  const columns = currentTable?.columns || [];
  const isCurrentTableProfiled = columns.some(c => c.nullPercentage !== undefined);
  const totalProfiledRows = tables.reduce((acc, t) => acc + (t.rowCount || 0), 0);
  const allColumns = tables.flatMap(t => t.columns || []);
  const highNullCount = allColumns.filter(c => (c.nullPercentage ?? 0) >= 40).length;
  const piiCount = allColumns.filter(c => Boolean(c.piiFlag)).length;

  const filteredCols = columns.filter(c => c.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <span>Data Quality &amp; Profiler</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Inspect null sparsity distribution, distinct cardinality ratios, and sensitive attribute heuristics.
          </p>
        </div>

        <button
          onClick={() => handleProfileTable()}
          disabled={profiling}
          className="px-3.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-2 shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RotateCw className={`w-3.5 h-3.5 ${profiling ? 'animate-spin' : ''}`} />
          <span>{profiling ? 'Profiling...' : 'Run Full Profiler'}</span>
        </button>
      </div>

      {profilingMessage && (
        <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{profilingMessage}</span>
          </div>
          <button onClick={() => setProfilingMessage(null)} className="text-[11px] underline">Dismiss</button>
        </div>
      )}

      {profilingError && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-medium">{profilingError}</span>
          </div>
          <button onClick={() => setProfilingError(null)} className="text-[11px] underline">Dismiss</button>
        </div>
      )}

      {!isCurrentTableProfiled && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700 shrink-0 mt-0.5 shadow-xs">
              <Sparkles className="w-4 h-4 text-slate-700" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">Table &quot;{currentTable?.name}&quot; Has Not Been Profiled Yet</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Execute bounded sample profiling to determine null rates, cardinality ratios, and sensitive attribute flags.
              </p>
            </div>
          </div>
          <button
            onClick={() => handleProfileTable(currentTable?.name)}
            disabled={profiling}
            className="px-4 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-2 shrink-0 transition-colors cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Profile &quot;{currentTable?.name}&quot;</span>
          </button>
        </div>
      )}

      {/* Top Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
          <span className="text-[10px] font-mono uppercase text-slate-500 block font-semibold">Total Records</span>
          <div className="text-xl font-bold text-slate-900 font-mono mt-1">
            {totalProfiledRows.toLocaleString()}
          </div>
          <span className="text-[11px] text-slate-500 mt-0.5 block">{tables.length} tables cataloged</span>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
          <span className="text-[10px] font-mono uppercase text-slate-500 block font-semibold">Quality Anomalies</span>
          <div className={`text-xl font-bold font-mono mt-1 ${qualityFindings.length > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {qualityFindings.length}
          </div>
          <span className="text-[11px] text-slate-500 mt-0.5 block">Format &amp; null alerts</span>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
          <span className="text-[10px] font-mono uppercase text-slate-500 block font-semibold">High Null Columns</span>
          <div className={`text-xl font-bold font-mono mt-1 ${highNullCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
            {highNullCount}
          </div>
          <span className="text-[11px] text-slate-500 mt-0.5 block">&gt;40% missing data</span>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
          <span className="text-[10px] font-mono uppercase text-slate-500 block font-semibold">Sensitive Columns</span>
          <div className={`text-xl font-bold font-mono mt-1 ${piiCount > 0 ? 'text-blue-700' : 'text-slate-900'}`}>
            {piiCount}
          </div>
          <span className="text-[11px] text-slate-500 mt-0.5 block">Detected credentials/PII</span>
        </div>
      </div>

      {/* Table Selector & Column Profiler */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">Select Table:</span>
            <select
              value={currentTable?.name || ''}
              onChange={e => setSelectedTable(e.target.value)}
              className="bg-white border border-slate-300 text-xs text-slate-900 px-3 py-1.5 rounded-md focus:outline-none focus:border-slate-500 font-semibold"
            >
              {tables.map(t => (
                <option key={t.name} value={t.name}>
                  {t.name} ({t.rowCount ?? 0} rows)
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            placeholder="Search columns..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="px-3 py-1.5 rounded-md bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-500 w-52"
          />
        </div>

        {/* Columns Profile Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Column</th>
                <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Data Type</th>
                <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Nullable</th>
                <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Null %</th>
                <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Distinct Values</th>
                <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Sensitive Flag</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
              {filteredCols.map(c => {
                const nullPct = c.nullPercentage ?? (c.nullCount !== undefined && currentTable.rowCount > 0 ? Math.round((c.nullCount / currentTable.rowCount) * 100) : undefined);
                return (
                  <tr key={c.name} className="hover:bg-slate-50">
                    <td className="p-2.5 font-bold text-slate-900 flex items-center gap-1.5">
                      {c.isPrimaryKey && <Key className="w-3 h-3 text-amber-600" />}
                      <span>{c.name}</span>
                    </td>
                    <td className="p-2.5 text-slate-600">{c.dataType}</td>
                    <td className="p-2.5 text-slate-600">
                      {c.isNullable ?? c.nullable ? 'YES' : 'NO'}
                    </td>
                    <td className="p-2.5">
                      {nullPct !== undefined ? (
                        <div className="flex items-center gap-2">
                          <span className={`font-bold ${nullPct >= 40 ? 'text-amber-700' : 'text-slate-800'}`}>
                            {nullPct}%
                          </span>
                          <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${nullPct >= 40 ? 'bg-amber-500' : 'bg-slate-400'}`}
                              style={{ width: `${Math.min(100, nullPct)}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic">Not profiled</span>
                      )}
                    </td>
                    <td className="p-2.5 text-slate-800">
                      {c.distinctCount !== undefined ? c.distinctCount.toLocaleString() : '--'}
                    </td>
                    <td className="p-2.5">
                      {c.piiFlag ? (
                        <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold border border-rose-200 text-[10px]">
                          {c.piiFlag.type} ({c.piiFlag.confidence}%)
                        </span>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default DataQualityPage;
