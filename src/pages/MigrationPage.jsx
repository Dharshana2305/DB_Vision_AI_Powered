import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Download, Eye, Play, AlertTriangle, CheckCircle2, Loader2, Server, FileDown } from 'lucide-react';
import { api } from '../api.js';
import { useProject } from '../context/ProjectContext.jsx';

const card = 'bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs';
const input = 'w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 text-xs focus:outline-none focus:border-slate-500 font-mono';
const btn = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

const DEFAULT_PORTS = { mysql: 3306, postgres: 5432, mongodb: 27017 };

export const MigrationPage = ({ onNavigateToTab }) => {
  const { activeProject } = useProject();
  const projectId = activeProject?.id;

  const [options, setOptions] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [target, setTarget] = useState(null);
  const [mode, setMode] = useState('download');
  const [server, setServer] = useState({ host: 'localhost', port: '', username: '', password: '', databaseName: '', connectionString: '' });
  const [dropIfExists, setDropIfExists] = useState(false);

  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [openTable, setOpenTable] = useState(null);
  const [error, setError] = useState(null);

  const [job, setJob] = useState(null);
  const pollRef = useRef(null);

  useEffect(() => {
    setOptions(null);
    setLoadError(null);
    setPreview(null);
    setJob(null);
    setTarget(null);
    if (!projectId) return;
    api.getMigrationOptions(projectId)
      .then(res => {
        setOptions(res);
        setTarget(res.targets[0]?.engine || null);
      })
      .catch(err => setLoadError(err.message));
  }, [projectId]);

  useEffect(() => () => clearInterval(pollRef.current), []);

  useEffect(() => {
    setPreview(null);
    if (target === 'sqlite') setMode('download');
  }, [target]);

  if (!projectId) {
    return (
      <div className="p-8 max-w-3xl mx-auto text-sm text-slate-600">
        Select or create a workspace first.
        <button className="ml-2 underline" onClick={() => onNavigateToTab('projects')}>Open workspaces</button>
      </div>
    );
  }

  const busy = job?.status === 'running';

  const runPreview = async () => {
    setError(null);
    setPreviewing(true);
    try {
      const res = await api.previewMigration(projectId, target);
      setPreview(res.preview);
    } catch (err) {
      setError(err.message);
    } finally {
      setPreviewing(false);
    }
  };

  const poll = jobId => {
    clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await api.getMigrationJob(projectId, jobId);
        setJob(res.job);
        if (res.job.status !== 'running') clearInterval(pollRef.current);
      } catch (err) {
        clearInterval(pollRef.current);
        setError(err.message);
      }
    }, 800);
  };

  const start = async () => {
    setError(null);
    setJob(null);
    try {
      const payload = { mode, targetType: target, options: { dropIfExists } };
      if (mode === 'execute') {
        payload.target = {
          host: server.host,
          port: server.port ? Number(server.port) : DEFAULT_PORTS[target],
          username: server.username,
          password: server.password,
          databaseName: server.databaseName,
          connectionString: server.connectionString || undefined
        };
      }
      const res = await api.startMigration(projectId, payload);
      setJob(res.job);
      poll(res.job.id);
    } catch (err) {
      setError(err.message);
    }
  };

  const setS = k => e => setServer(s => ({ ...s, [k]: e.target.value }));
  const execReady = mode !== 'execute' || server.connectionString || (server.host && server.databaseName);
  const tables = job?.progress?.tables || [];
  const totalRows = tables.reduce((n, t) => n + t.total, 0);
  const doneRows = tables.reduce((n, t) => n + t.done, 0);
  const pct = totalRows ? Math.min(100, Math.round((doneRows / totalRows) * 100)) : job?.status === 'done' ? 100 : 0;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5 text-xs">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
          <ArrowRightLeft className="w-5 h-5" /> Convert Database
        </h1>
        <p className="text-slate-600 mt-1">
          Convert the database connected to this workspace to another engine: schema, indexes, foreign keys and data.
          The source is only read, never modified.
        </p>
      </div>

      {loadError && (
        <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-between">
          <span>{loadError}</span>
          <button className="underline" onClick={() => onNavigateToTab('connection')}>Connect Database</button>
        </div>
      )}

      {options && (
        <>
          <div className={card}>
            <div className="font-semibold text-slate-900">Supported conversions</div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {options.pairs.map(p => {
                const active = p.available && p.to === target;
                return (
                  <button
                    key={`${p.from}-${p.to}`}
                    disabled={!p.available || busy}
                    onClick={() => setTarget(p.to)}
                    className={`text-left px-3 py-2 rounded-md border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : p.available
                          ? 'bg-white border-slate-300 hover:border-slate-500 text-slate-800'
                          : 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    {p.fromLabel} <span className="opacity-60">→</span> {p.toLabel}
                  </button>
                );
              })}
            </div>
            <p className="text-slate-500">
              This workspace is connected to <b>{options.source.label}</b>, so the highlighted conversions are available.
              Connect a different database to use the others.
            </p>
          </div>

          <div className={card}>
            <div className="font-semibold text-slate-900">Output</div>
            <div className="flex flex-wrap gap-3">
              <label className={`flex items-start gap-2 p-3 rounded-md border cursor-pointer ${mode === 'download' ? 'border-slate-900 bg-slate-50' : 'border-slate-200'}`}>
                <input type="radio" checked={mode === 'download'} onChange={() => setMode('download')} className="mt-0.5" />
                <span>
                  <span className="font-medium flex items-center gap-1.5"><FileDown className="w-3.5 h-3.5" /> Download a file</span>
                  <span className="block text-slate-500">
                    {target === 'sqlite' && 'A ready-to-open .sqlite database.'}
                    {(target === 'mysql' || target === 'postgres') && 'A .sql script with schema and data.'}
                    {target === 'mongodb' && 'A JSON file with documents and indexes.'}
                  </span>
                </span>
              </label>
              {target !== 'sqlite' && (
                <label className={`flex items-start gap-2 p-3 rounded-md border cursor-pointer ${mode === 'execute' ? 'border-slate-900 bg-slate-50' : 'border-slate-200'}`}>
                  <input type="radio" checked={mode === 'execute'} onChange={() => setMode('execute')} className="mt-0.5" />
                  <span>
                    <span className="font-medium flex items-center gap-1.5"><Server className="w-3.5 h-3.5" /> Write to a server</span>
                    <span className="block text-slate-500">Create the tables / collections directly in an existing, reachable database.</span>
                  </span>
                </label>
              )}
            </div>

            {mode === 'execute' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <label className="space-y-1"><span className="text-slate-600">Host</span><input className={input} value={server.host} onChange={setS('host')} /></label>
                  <label className="space-y-1"><span className="text-slate-600">Port</span><input className={input} placeholder={String(DEFAULT_PORTS[target])} value={server.port} onChange={setS('port')} /></label>
                  <label className="space-y-1"><span className="text-slate-600">Username</span><input className={input} value={server.username} onChange={setS('username')} /></label>
                  <label className="space-y-1"><span className="text-slate-600">Password</span><input type="password" autoComplete="new-password" className={input} value={server.password} onChange={setS('password')} /></label>
                </div>
                <label className="space-y-1 block">
                  <span className="text-slate-600">Target database name (must already exist)</span>
                  <input className={input} value={server.databaseName} onChange={setS('databaseName')} />
                </label>
                <label className="space-y-1 block">
                  <span className="text-slate-600">…or connection string (optional)</span>
                  <input className={input} placeholder={target === 'mongodb' ? 'mongodb+srv://…' : target === 'postgres' ? 'postgresql://user:pass@host/db' : 'mysql://user:pass@host/db'} value={server.connectionString} onChange={setS('connectionString')} />
                </label>
                <label className="flex items-start gap-2 p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800">
                  <input type="checkbox" checked={dropIfExists} onChange={e => setDropIfExists(e.target.checked)} className="mt-0.5" />
                  <span>
                    <b>Replace existing tables / collections with the same names.</b> Their current contents will be deleted.
                    Leave unchecked to stop if the target already contains any of them.
                  </span>
                </label>
                <p className="text-slate-500">Credentials are used for this conversion only and are not stored.</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button className={`${btn} bg-white border border-slate-300 hover:bg-slate-50 text-slate-800`} disabled={!target || previewing || busy} onClick={runPreview}>
                {previewing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />} Preview conversion
              </button>
              <button className={`${btn} bg-slate-900 text-white hover:bg-slate-700`} disabled={!target || busy || !execReady} onClick={start}>
                {mode === 'download' ? <Download className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {mode === 'download' ? 'Convert & prepare download' : 'Convert & write to server'}
              </button>
            </div>
            {error && <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-700">{error}</div>}
          </div>
        </>
      )}

      {job && (
        <div className={card}>
          <div className="flex items-center justify-between">
            <div className="font-semibold text-slate-900 flex items-center gap-2">
              {job.status === 'running' && <Loader2 className="w-4 h-4 animate-spin" />}
              {job.status === 'done' && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
              {job.status === 'error' && <AlertTriangle className="w-4 h-4 text-rose-600" />}
              {job.status === 'running' ? `Converting: ${job.progress?.phase || 'starting'}…` : job.status === 'done' ? 'Conversion complete' : 'Conversion failed'}
            </div>
            <span className="font-mono text-slate-500">{doneRows.toLocaleString()} / {totalRows.toLocaleString()} rows</span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div className={`h-full ${job.status === 'error' ? 'bg-rose-500' : 'bg-slate-800'} transition-all`} style={{ width: `${pct}%` }} />
          </div>
          {job.error && <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-700 whitespace-pre-wrap">{job.error}</div>}
          {job.status === 'error' && mode === 'execute' && <p className="text-slate-500">Changes made to the target were rolled back where the database supports it.</p>}
          {tables.length > 0 && (
            <div className="grid md:grid-cols-2 gap-x-6 gap-y-1 font-mono">
              {tables.map(t => (
                <div key={t.name} className="flex justify-between text-slate-600">
                  <span className="truncate">{t.name}</span>
                  <span>{t.status === 'done' ? '✓' : t.status === 'running' ? '…' : ''} {t.done.toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
          {job.status === 'done' && job.hasFile && (
            <button className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`} onClick={() => api.downloadMigrationFile(projectId, job.id, job.filename).catch(e => setError(e.message))}>
              <Download className="w-3.5 h-3.5" /> Download {job.filename}
            </button>
          )}
          {job.status === 'done' && job.mode === 'execute' && <p className="text-emerald-700">Data was written to the target server.</p>}
          {job.warnings?.length > 0 && <Warnings items={job.warnings} />}
        </div>
      )}

      {preview && (
        <div className={card}>
          <div className="flex items-center justify-between">
            <div className="font-semibold text-slate-900">
              Preview: {preview.source.label} → {preview.target.label}
            </div>
            <span className="text-slate-500">{preview.totals.tables} tables · ~{preview.totals.rows.toLocaleString()} rows</span>
          </div>
          {preview.warnings.length > 0 && <Warnings items={preview.warnings} />}
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
            {preview.tables.map(t => (
              <div key={t.name}>
                <button className="w-full flex items-center justify-between px-3 py-2 hover:bg-slate-50" onClick={() => setOpenTable(openTable === t.name ? null : t.name)}>
                  <span className="font-mono font-medium">{t.name}</span>
                  <span className="text-slate-500">{t.columns.length} cols · {t.rows.toLocaleString()} rows · {t.indexes} idx · {t.foreignKeys} fk</span>
                </button>
                {openTable === t.name && (
                  <table className="w-full text-left font-mono bg-slate-50">
                    <thead><tr className="text-slate-500"><th className="px-3 py-1">Column</th><th className="px-3 py-1">{preview.source.label}</th><th className="px-3 py-1">{preview.target.label}</th></tr></thead>
                    <tbody>
                      {t.columns.map(c => (
                        <tr key={c.name} className="border-t border-slate-200"><td className="px-3 py-1">{c.name}</td><td className="px-3 py-1">{c.from}</td><td className="px-3 py-1">{c.to}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </div>
          <details>
            <summary className="cursor-pointer text-slate-700 font-medium">Generated schema</summary>
            <pre className="mt-2 p-3 bg-slate-900 text-slate-100 rounded-md overflow-auto max-h-96 text-[11px]">{preview.script}</pre>
          </details>
        </div>
      )}
    </div>
  );
};

const Warnings = ({ items }) => (
  <details className="p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900" open={items.length <= 5}>
    <summary className="cursor-pointer font-medium flex items-center gap-1.5 inline-flex">
      <AlertTriangle className="w-3.5 h-3.5" /> {items.length} note{items.length === 1 ? '' : 's'} about this conversion
    </summary>
    <ul className="list-disc pl-5 mt-2 space-y-0.5">
      {items.map((w, i) => <li key={i}>{w}</li>)}
    </ul>
  </details>
);

export default MigrationPage;
