import React, { useState, useRef } from 'react';
import {
  FolderKanban,
  Plus,
  Trash2,
  CheckCircle2,
  Database,
  ArrowRight,
  AlertCircle,
  Upload,
  Server,
  FileText
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';

const DEFAULT_PORTS = { postgresql: 5432, mysql: 3306, mongodb: 27017 };
const DB_TYPES = [
  { value: 'sqlite', label: 'SQLite (database file or SQL script)' },
  { value: 'postgresql', label: 'PostgreSQL' },
  { value: 'mysql', label: 'MySQL / MariaDB' },
  { value: 'mongodb', label: 'MongoDB' }
];

export const ProjectsPage = ({ onNavigateToTab }) => {
  const {
    projects,
    activeProject,
    switchProject,
    createProject,
    deleteProject,
    refreshProjects,
    openProject
  } = useProject();

  const [showModal, setShowModal] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [databaseType, setDatabaseType] = useState('sqlite');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  // Data source chosen in the dialog: upload a file, or fetch from a live server
  const [sourceMode, setSourceMode] = useState('upload');
  const [file, setFile] = useState(null);
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState(5432);
  const [database, setDatabase] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [connectionString, setConnectionString] = useState('');
  const [uploadProgress, setUploadProgress] = useState(null);
  const [createdProject, setCreatedProject] = useState(null);
  const fileInputRef = useRef(null);

  const supportsServer = databaseType !== 'sqlite';
  const supportsUpload = databaseType !== 'mongodb';
  const effectiveMode = !supportsServer ? 'upload' : !supportsUpload ? 'server' : sourceMode;

  const resetForm = () => {
    setName('');
    setDescription('');
    setDatabaseType('sqlite');
    setSourceMode('upload');
    setFile(null);
    setHost('localhost');
    setPort(5432);
    setDatabase('');
    setUsername('');
    setPassword('');
    setConnectionString('');
    setUploadProgress(null);
    setCreatedProject(null);
    setErrorMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleTypeChange = (type) => {
    setDatabaseType(type);
    if (DEFAULT_PORTS[type]) setPort(DEFAULT_PORTS[type]);
    if (type === 'mongodb') setSourceMode('server');
    else if (type === 'sqlite') setSourceMode('upload');
    setFile(null);
    setErrorMsg(null);
  };

  const handleFileChosen = (f) => {
    if (!f) return;
    if (!/\.(sql|db|sqlite|sqlite3)$/i.test(f.name)) {
      setErrorMsg('Unsupported format. Supported extensions: .sql, .db, .sqlite, .sqlite3.');
      return;
    }
    setErrorMsg(null);
    setFile(f);
  };

  const canSubmit = () => {
    if (!name.trim()) return false;
    if (effectiveMode === 'upload') return Boolean(file);
    // MongoDB: a connection string alone is enough; credentials are optional (local Compass has none)
    if (databaseType === 'mongodb') {
      return Boolean(connectionString.trim() || (host.trim() && database.trim()));
    }
    return Boolean(host.trim() && database.trim() && username.trim());
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!canSubmit() || loading) return;
    setLoading(true);
    setErrorMsg(null);

    let project = createdProject;
    try {
      if (!project) {
        project = await createProject({
          name: name.trim(),
          description: description.trim(),
          databaseType
        });
        setCreatedProject(project);
      }

      if (effectiveMode === 'upload') {
        await api.uploadDatabaseFile(project.id, file, setUploadProgress);
      } else {
        const res = await api.connectDatabase(project.id, {
          type: databaseType,
          host: host.trim(),
          port: Number(port),
          database: database.trim(),
          databaseName: database.trim(),
          username: username.trim(),
          password,
          ...(databaseType === 'mongodb' && connectionString.trim() ? { connectionString: connectionString.trim() } : {})
        });
        if (!res.success) {
          throw new Error(res.testResult?.message || res.message || 'Connection test failed. Please verify the server details.');
        }
      }

      // Open the newly created workspace and land on its dashboard
      await openProject(project.id);
      resetForm();
      setShowModal(false);
      if (onNavigateToTab) onNavigateToTab('dashboard');
    } catch (err) {
      await refreshProjects().catch(() => {});
      setErrorMsg(
        project
          ? `Workspace "${project.name}" was created, but the database could not be attached: ${err.message}. Fix the details and press the button again to retry.`
          : `Failed to create workspace: ${err.message}`
      );
    } finally {
      setLoading(false);
      setUploadProgress(null);
    }
  };

  const handleDelete = async (id, e) => {
    e.stopPropagation();
    if (!window.confirm('Are you sure you want to delete this workspace and all associated audits?')) {
      return;
    }
    try {
      await deleteProject(id);
    } catch (err) {
      console.error('Delete failed:', err);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <FolderKanban className="w-5 h-5 text-slate-700" />
            <span>Workspaces</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage your project workspaces, select target databases, and review audit history.
          </p>
        </div>

        <button
          onClick={() => {
            resetForm();
            setShowModal(true);
          }}
          className="px-3.5 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>New Workspace</span>
        </button>
      </div>

      {/* Workspaces Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {projects.map(p => {
          const isActive = activeProject?.id === p.id;
          const isConnected = p.connectionStatus === 'CONNECTED';
          const isError = p.connectionStatus === 'ERROR';

          return (
            <div
              key={p.id}
              onClick={() => switchProject(p.id)}
              className={`bg-white border rounded-lg p-5 flex flex-col justify-between transition-all cursor-pointer ${
                isActive
                  ? 'border-slate-900 ring-1 ring-slate-900 shadow-xs'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 uppercase font-mono">
                      {p.databaseType}
                    </span>

                    {isConnected ? (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                        Connected
                      </span>
                    ) : isError ? (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1">
                        <AlertCircle className="w-3 h-3" />
                        Error
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                        Disconnected
                      </span>
                    )}
                  </div>

                  {isActive ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-900 text-white flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Current
                    </span>
                  ) : (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        switchProject(p.id);
                      }}
                      className="text-xs text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                    >
                      Select &rarr;
                    </button>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-900">{p.name}</h3>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                    {p.description || 'No description provided.'}
                  </p>
                </div>

                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100 text-[11px] text-slate-600 flex items-center justify-between">
                  <span className="truncate">
                    {p.connectionConfig?.name ? (
                      <span className="font-mono text-slate-800">File: {p.connectionConfig.name}</span>
                    ) : p.connectionConfig?.database ? (
                      <span className="font-mono text-slate-800">{p.connectionConfig.host}:{p.connectionConfig.port}/{p.connectionConfig.database}</span>
                    ) : (
                      <span className="text-slate-400 italic">No database connected yet</span>
                    )}
                  </span>
                  {p.latestHealthScore && (
                    <span className="font-mono text-slate-900 font-bold ml-2">
                      Score: {p.latestHealthScore.overall}/100
                    </span>
                  )}
                </div>
              </div>

              {/* Card Footer Actions */}
              <div className="pt-3.5 mt-3.5 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-400 font-mono text-[11px]">
                  {new Date(p.createdAt).toLocaleDateString()}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      switchProject(p.id);
                      onNavigateToTab('connection');
                    }}
                    className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-xs flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Database className="w-3 h-3 text-slate-500" />
                    <span>Database</span>
                  </button>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      switchProject(p.id);
                      onNavigateToTab('dashboard');
                    }}
                    className="px-3 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-medium text-xs flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span>Open</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>

                  <button
                    onClick={(e) => handleDelete(p.id, e)}
                    className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                    title="Delete Workspace"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* New Workspace Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg p-6 w-full max-w-md max-h-[92vh] overflow-y-auto space-y-4 shadow-xl">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FolderKanban className="w-5 h-5 text-slate-700" />
                <span>Create New Workspace</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Workspaces isolate database schemas, findings, and optimization reports.
              </p>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-medium mb-1">Workspace Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="e.g. Production PostgreSQL Audit"
                  className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Scope or context for this database audit..."
                  className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Database Type *</label>
                <select
                  value={databaseType}
                  onChange={e => handleTypeChange(e.target.value)}
                  disabled={Boolean(createdProject)}
                  className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 text-xs"
                >
                  {DB_TYPES.map(t => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
              </div>

              {/* Data source depends on the selected database type */}
              <div className="space-y-3 p-3.5 rounded-md bg-slate-50 border border-slate-200">
                {supportsServer && supportsUpload && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSourceMode('upload')}
                      className={`px-3 py-2 rounded-md border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${effectiveMode === 'upload' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}`}
                    >
                      <Upload className="w-3.5 h-3.5" /> Upload file
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceMode('server')}
                      className={`px-3 py-2 rounded-md border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${effectiveMode === 'server' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}`}
                    >
                      <Server className="w-3.5 h-3.5" /> Fetch from server
                    </button>
                  </div>
                )}

                {effectiveMode === 'upload' ? (
                  <div className="space-y-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".sql,.sqlite,.db,.sqlite3"
                      onChange={e => handleFileChosen(e.target.files?.[0])}
                      className="hidden"
                    />
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      className="border-2 border-dashed border-slate-300 hover:border-slate-500 rounded-md p-4 text-center cursor-pointer bg-white"
                    >
                      {file ? (
                        <div className="flex items-center justify-center gap-2 text-slate-800 font-medium">
                          <FileText className="w-4 h-4" />
                          <span className="truncate">{file.name}</span>
                          <span className="text-slate-400 font-mono">({(file.size / (1024 * 1024)).toFixed(2)} MB)</span>
                        </div>
                      ) : (
                        <div className="text-slate-600">
                          <Upload className="w-5 h-5 mx-auto mb-1 text-slate-500" />
                          Click to choose a <span className="font-mono">.sqlite / .db / .sql</span> file
                        </div>
                      )}
                    </div>
                    {databaseType !== 'sqlite' && (
                      <p className="text-[11px] text-slate-500">
                        {DB_TYPES.find(t => t.value === databaseType)?.label} SQL scripts are analysed in a local SQLite sandbox, so engine-specific syntax may not import.
                      </p>
                    )}
                    {uploadProgress && (
                      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div className="h-full bg-slate-900 transition-all" style={{ width: `${uploadProgress.percent}%` }} />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    {databaseType === 'mongodb' && (
                      <div className="col-span-2">
                        <label className="block text-slate-600 mb-1">Connection string <span className="text-slate-400">(optional - Atlas / Compass)</span></label>
                        <input type="text" value={connectionString} onChange={e => setConnectionString(e.target.value)} placeholder="mongodb://localhost:27017/mydb  or  mongodb+srv://user:pass@cluster.mongodb.net/mydb" className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 font-mono" />
                        <p className="text-[11px] text-slate-500 mt-1">Or fill in the fields below. Username and password are only needed when authentication is enabled (e.g. Atlas).</p>
                      </div>
                    )}
                    <div>
                      <label className="block text-slate-600 mb-1">Host</label>
                      <input type="text" value={host} onChange={e => setHost(e.target.value)} placeholder="localhost" className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500" />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Port</label>
                      <input type="number" value={port} onChange={e => setPort(e.target.value)} className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500" />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-slate-600 mb-1">Database name</label>
                      <input type="text" value={database} onChange={e => setDatabase(e.target.value)} placeholder="production_db" className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500" />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Username {databaseType === 'mongodb' && <span className="text-slate-400">(optional)</span>}</label>
                      <input type="text" value={username} onChange={e => setUsername(e.target.value)} autoComplete="off" className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500" />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Password {databaseType === 'mongodb' && <span className="text-slate-400">(optional)</span>}</label>
                      <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500" />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => { setShowModal(false); resetForm(); }}
                  className="px-3 py-1.5 rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading || !canSubmit()}
                  className="px-4 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold transition-all cursor-pointer disabled:opacity-50"
                >
                  {loading ? 'Working...' : createdProject ? 'Retry Connection' : effectiveMode === 'upload' ? 'Create & Upload' : 'Create & Connect'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProjectsPage;
