import React, { useState, useEffect } from 'react';
import {
  Terminal,
  Play,
  Zap,
  ShieldAlert,
  CheckCircle,
  Copy,
  Clock,
  ArrowRight
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';
import { ChartVisualizer } from '../components/ChartVisualizer.jsx';
import { SeverityBadge } from '../components/SeverityBadge.jsx';

export const SqlAnalyzerPage = () => {
  const { activeProject, schema, refreshSchema, refreshReviewData } = useProject();
  const isMongo = activeProject?.databaseType === 'mongodb';
  const [indexMessage, setIndexMessage] = useState(null);
  const [creatingIndex, setCreatingIndex] = useState(false);

  const [sql, setSql] = useState(`SELECT * 
FROM orders o, users u 
WHERE o.user_id = u.id 
  AND u.email LIKE '%gmail.com'`);

  const [analyzing, setAnalyzing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [benchmarking, setBenchmarking] = useState(false);

  const [analysis, setAnalysis] = useState(null);
  const [queryResult, setQueryResult] = useState(null);
  const [benchmarkResult, setBenchmarkResult] = useState(null);
  const [error, setError] = useState(null);

  // MongoDB workspaces use JSON queries instead of SQL
  useEffect(() => {
    if (!isMongo) return;
    const first = schema?.tables?.[0];
    const field = first?.columns?.find(c => c.name !== '_id')?.name || '_id';
    setSql(JSON.stringify({ collection: first?.name || 'collection', filter: { [field]: 'value' }, sort: { [field]: 1 }, limit: 20 }, null, 2));
    setAnalysis(null);
    setQueryResult(null);
    setBenchmarkResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMongo, activeProject?.id, schema?.tables?.[0]?.name]);

  const handleCreateIndex = async (operation) => {
    setCreatingIndex(true);
    setIndexMessage(null);
    setError(null);
    try {
      const res = await api.createMongoIndex(activeProject.id, operation);
      setIndexMessage(res.message || 'Index created.');
      await refreshSchema();
      await refreshReviewData();
      const again = await api.analyzeSql(activeProject.id, sql);
      setAnalysis(again.analysis);
    } catch (err) {
      setError(err.message);
    } finally {
      setCreatingIndex(false);
    }
  };

  const mongoSnippets = (schema?.tables || []).slice(0, 3).map(t => {
    const field = t.columns?.find(c => c.name !== '_id')?.name || '_id';
    return { name: `Find in ${t.name}`, sql: JSON.stringify({ collection: t.name, filter: { [field]: 'value' }, limit: 20 }, null, 2) };
  });

  const sampleSnippets = isMongo ? mongoSnippets : [
    {
      name: 'Cartesian Join & SELECT *',
      sql: `SELECT * FROM orders o, users u WHERE o.user_id = u.id AND u.email LIKE '%gmail.com'`
    },
    {
      name: 'SQL Injection Pattern',
      sql: `SELECT * FROM users WHERE username = 'admin' OR '1'='1' -- bypass auth`
    },
    {
      name: 'Aggregation Query',
      sql: `SELECT u.id, u.username, COUNT(o.id) as order_count, SUM(o.total_amount) as total_spent
FROM users u
JOIN orders o ON u.id = o.user_id
GROUP BY u.id, u.username
ORDER BY total_spent DESC
LIMIT 10;`
    }
  ];

  const handleAnalyze = async () => {
    if (!activeProject || !sql.trim()) return;
    setAnalyzing(true);
    setError(null);
    try {
      const res = await api.analyzeSql(activeProject.id, sql);
      setAnalysis(res.analysis);
    } catch (err) {
      setError(err.message || 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleExecute = async (queryToRun = sql) => {
    if (!activeProject) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await api.executeSql(activeProject.id, queryToRun);
      setQueryResult(res.result);
    } catch (err) {
      setError(err.message || 'Query execution failed');
    } finally {
      setExecuting(false);
    }
  };

  const handleBenchmark = async () => {
    if (!activeProject || !sql.trim()) return;
    setBenchmarking(true);
    setError(null);
    try {
      const res = await api.benchmarkSql(activeProject.id, sql, analysis?.optimizedSql);
      setBenchmarkResult(res);
    } catch (err) {
      setError(err.message || 'Benchmarking failed');
    } finally {
      setBenchmarking(false);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">SQL Optimizer &amp; AST Profiler</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Inspect query performance, detect injection hazards, generate index-covering SQL, and benchmark latency.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Snippet Picker */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
        <span className="text-slate-500 text-[11px] uppercase font-bold shrink-0">Presets:</span>
        {sampleSnippets.map((snip, i) => (
          <button
            key={i}
            onClick={() => {
              setSql(snip.sql);
              setAnalysis(null);
              setQueryResult(null);
              setBenchmarkResult(null);
            }}
            className="px-2.5 py-1 rounded-md bg-white border border-slate-200 text-slate-700 hover:border-slate-400 whitespace-nowrap cursor-pointer transition-colors shadow-xs"
          >
            {snip.name}
          </button>
        ))}
      </div>

      {/* SQL Editor Area */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <Terminal className="w-4 h-4 text-slate-600" />
            <span>SQL Query Editor</span>
          </div>
          <span className="text-[11px] text-slate-400 font-mono">ANSI SQL</span>
        </div>

        <textarea
          rows={5}
          value={sql}
          onChange={e => setSql(e.target.value)}
          placeholder={isMongo ? 'Write a MongoDB JSON query: {"collection": "orders", "filter": {"status": "paid"}}' : 'Paste or write your SQL query here...'}
          className="w-full p-3 rounded-md bg-slate-900 text-xs font-mono text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-500 resize-y"
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-[11px] text-slate-500">
            Strict read-only execution prevents unauthorized schema or record corruption.
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleAnalyze}
              disabled={analyzing || !sql.trim()}
              className="px-3 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Zap className={`w-3.5 h-3.5 text-slate-600 ${analyzing ? 'animate-spin' : ''}`} />
              <span>{analyzing ? 'Analyzing AST...' : 'Analyze SQL'}</span>
            </button>

            <button
              onClick={() => handleExecute(sql)}
              disabled={executing || !sql.trim()}
              className="px-3.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
            >
              <Play className={`w-3.5 h-3.5 ${executing ? 'animate-spin' : ''}`} />
              <span>{executing ? 'Executing...' : 'Run Query'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Analysis Output */}
      {analysis && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Query Analysis &amp; Optimization</h3>
              <p className="text-xs text-slate-500">{analysis.explanation}</p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`px-2 py-0.5 rounded font-mono text-xs font-bold ${
                analysis.safetyRisk === 'SAFE' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}>
                {analysis.safetyRisk}
              </span>
            </div>
          </div>

          {analysis.issues?.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">Detected Optimization Hazards</span>
              <div className="space-y-1">
                {analysis.issues.map((iss, i) => (
                  <div key={i} className="p-2.5 rounded bg-slate-50 border border-slate-200 text-xs flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <SeverityBadge severity={iss.severity} size="sm" />
                      <span className="text-slate-800">{iss.message}</span>
                    </div>
                    {iss.line && <span className="text-[10px] font-mono text-slate-400">Line {iss.line}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {analysis.optimizedSql && analysis.optimizedSql !== analysis.originalSql && (
            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">Recommended Optimized Query:</span>
                <button
                  onClick={() => handleExecute(analysis.optimizedSql)}
                  disabled={executing}
                  className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  <span>Execute Optimized</span>
                </button>
              </div>
              <pre className="p-3 rounded-md bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                {analysis.optimizedSql}
              </pre>
            </div>
          )}

          {isMongo && analysis.indexRecommendations?.length > 0 && (
            <div className="space-y-2 pt-2">
              <span className="text-xs font-bold text-slate-900">Suggested index:</span>
              {analysis.indexRecommendations.map((rec, i) => (
                <div key={i} className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2">
                  <p className="text-xs text-slate-700">{rec.description}</p>
                  <pre className="p-2.5 rounded bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">{JSON.stringify(rec.operation, null, 2)}</pre>
                  <button
                    onClick={() => handleCreateIndex(rec.operation)}
                    disabled={creatingIndex}
                    className="px-3 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {creatingIndex ? 'Creating...' : 'Create this index in MongoDB'}
                  </button>
                </div>
              ))}
            </div>
          )}
          {indexMessage && <div className="p-2.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{indexMessage}</div>}

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
            <span className="text-xs text-slate-500">{analysis.estimatedImpact}</span>
            <button
              onClick={handleBenchmark}
              disabled={benchmarking}
              className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Clock className={`w-3.5 h-3.5 text-slate-600 ${benchmarking ? 'animate-spin' : ''}`} />
              <span>{benchmarking ? 'Benchmarking...' : 'Benchmark Latency'}</span>
            </button>
          </div>

          {benchmarkResult && (
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
              <span className="font-bold text-slate-800">Benchmark Results:</span>
              <div className="grid grid-cols-3 gap-2 font-mono text-slate-700">
                <div>Original: {benchmarkResult.original?.averageExecutionMs ?? '--'}ms</div>
                <div>Optimized: {benchmarkResult.optimized?.averageExecutionMs ?? '--'}ms</div>
                <div className="text-emerald-700 font-bold">+{benchmarkResult.improvementPct}% Faster</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Query Execution Result Visualizer */}
      {queryResult && (
        <div className="space-y-2">
          <span className="text-xs font-bold text-slate-900">Query Output:</span>
          <ChartVisualizer queryResult={queryResult} />
        </div>
      )}
    </div>
  );
};

export default SqlAnalyzerPage;
