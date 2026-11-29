import React, { useState, useRef, useEffect } from 'react';
import {
  Database,
  Upload,
  Server,
  CheckCircle2,
  AlertCircle,
  FileCode,
  Unlink,
  Eye,
  EyeOff,
  Sparkles,
  RefreshCw,
  FolderOpen
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';

const DEFAULT_PORTS = {
  postgresql: 5432,
  postgres: 5432,
  mysql: 3306,
  mariadb: 3306,
  mongodb: 27017,
  sqlite: 0
};

export const ConnectionPage = ({ onNavigateToTab }) => {
  const {
    activeProject,
    refreshProjects,
    refreshSchema,
    refreshReviewData
  } = useProject();

  const [connectionMode, setConnectionMode] = useState('file');
  const [loading, setLoading] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);

  // Server Form
  const [dbType, setDbType] = useState('postgresql');
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState(5432);
  const [database, setDatabase] = useState('production_db');
  const [username, setUsername] = useState('postgres');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [connectionString, setConnectionString] = useState('');
  const [readOnly, setReadOnly] = useState(true);

  // Sample Databases list
  const [samples, setSamples] = useState([]);
  const [loadingSample, setLoadingSample] = useState(false);

  const fileInputRef = useRef(null);

  useEffect(() => {
    api.getSamples().then(res => {
      if (res.samples) setSamples(res.samples);
    }).catch(() => {});
  }, []);

  const handleEngineChange = (type) => {
    setDbType(type);
    if (DEFAULT_PORTS[type]) {
      setPort(DEFAULT_PORTS[type]);
    }
    // MongoDB (e.g. local Compass) usually needs no credentials
    if (type === 'mongodb') setUsername('');
    else if (!username) setUsername(type === 'mysql' ? 'root' : 'postgres');
  };

  const handleDisconnect = async () => {
    if (!activeProject || disconnecting) return;
    setDisconnecting(true);
    setStatusMessage(null);
    try {
      await api.disconnectDatabase(activeProject.id);
      setStatusMessage({ type: 'success', text: `Database disconnected from workspace "${activeProject.name}".` });
      await refreshProjects();
      await refreshSchema();
      await refreshReviewData();
    } catch (err) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to disconnect database' });
    } finally {
      setDisconnecting(false);
    }
  };

  const processUploadFile = async (file) => {
    if (!file) return;

    if (!activeProject) {
      setStatusMessage({
        type: 'error',
        text: 'Please select a workspace before connecting a database.'
      });
      return;
    }

    const extMatch = file.name.match(/\.(sql|db|sqlite|sqlite3)$/i);
    if (!extMatch) {
      setStatusMessage({
        type: 'error',
        text: 'Unsupported format. Supported extensions: .sql, .db, .sqlite, .sqlite3.'
      });
      return;
    }

    setLoading(true);
    setStatusMessage(null);
    setUploadProgress(null);

    try {
      await api.uploadDatabaseFile(activeProject.id, file, (progress) => {
        setUploadProgress(progress);
      });
      setStatusMessage({
        type: 'success',
        text: `Database "${file.name}" successfully attached and indexed (${(file.size / (1024 * 1024)).toFixed(2)} MB).`
      });
      await refreshProjects();
      await refreshSchema();
      await refreshReviewData();
    } catch (err) {
      setStatusMessage({ type: 'error', text: err.message || 'Upload failed' });
    } finally {
      setLoading(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConnectCredentials = async (e) => {
    e.preventDefault();
    if (!activeProject) {
      setStatusMessage({ type: 'error', text: 'Please select a workspace first.' });
      return;
    }
    setLoading(true);
    setStatusMessage(null);

    try {
      const config = {
        type: dbType,
        host: host.trim(),
        port: Number(port),
        database: database.trim(),
        databaseName: database.trim(),
        username: username.trim(),
        password,
        ...(dbType === 'mongodb' && connectionString.trim() ? { connectionString: connectionString.trim() } : {})
      };

      const res = await api.connectDatabase(activeProject.id, config);
      if (res.success) {
        setStatusMessage({
          type: 'success',
          text: res.message || `Successfully connected to ${dbType.toUpperCase()} server!`
        });
        await refreshProjects();
        await refreshSchema();
        await refreshReviewData();
      } else {
        setStatusMessage({
          type: 'error',
          text: res.testResult?.message || res.message || 'Connection test failed. Please verify credentials.'
        });
        await refreshProjects();
      }
    } catch (err) {
      setStatusMessage({ type: 'error', text: err.message || 'Connection error' });
      await refreshProjects();
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSample = async (sampleId) => {
    if (!activeProject) {
      setStatusMessage({ type: 'error', text: 'Please select a workspace first.' });
      return;
    }
    setLoadingSample(true);
    setStatusMessage(null);
    try {
      const res = await api.loadSample(activeProject.id, sampleId);
      setStatusMessage({ type: 'success', text: res.message || 'Sample database loaded successfully!' });
      await refreshProjects();
      await refreshSchema();
      await refreshReviewData();
    } catch (err) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to load sample database' });
    } finally {
      setLoadingSample(false);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
          <Database className="w-5 h-5 text-slate-700" />
          <span>Connect Database</span>
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Connect your live database server, upload a SQLite file / SQL schema script, or evaluate a standard schema.
        </p>
      </div>

      {/* Active Workspace Status Banner */}
      <div className="p-4 rounded-lg bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-md bg-slate-100 flex items-center justify-center text-slate-700">
            <FolderOpen className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-medium">Active Workspace:</span>
              <span className="text-sm font-bold text-slate-900">{activeProject ? activeProject.name : 'None Selected'}</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Status:{' '}
              {activeProject?.connectionStatus === 'CONNECTED' ? (
                <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                  Connected ({activeProject.connectionConfig?.name || activeProject.databaseType})
                </span>
              ) : (
                <span className="text-amber-700 font-semibold inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                  Disconnected
                </span>
              )}
            </p>
          </div>
        </div>

        {activeProject?.connectionStatus === 'CONNECTED' && (
          <button
            onClick={handleDisconnect}
            disabled={disconnecting}
            className="px-3 py-1.5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Unlink className="w-3.5 h-3.5" />
            <span>{disconnecting ? 'Disconnecting...' : 'Disconnect Database'}</span>
          </button>
        )}
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-md text-xs flex items-center gap-2.5 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Connection Type Tabs */}
      <div className="flex border-b border-slate-200">
        <button
          onClick={() => setConnectionMode('file')}
          className={`pb-2.5 px-4 text-xs font-semibold flex items-center gap-2 transition-colors relative cursor-pointer ${
            connectionMode === 'file' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Upload File (.sqlite / .sql)</span>
          {connectionMode === 'file' && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-slate-900"></span>
          )}
        </button>

        <button
          onClick={() => setConnectionMode('server')}
          className={`pb-2.5 px-4 text-xs font-semibold flex items-center gap-2 transition-colors relative cursor-pointer ${
            connectionMode === 'server' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <Server className="w-3.5 h-3.5" />
          <span>Live Database Server</span>
          {connectionMode === 'server' && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-slate-900"></span>
          )}
        </button>

        <button
          onClick={() => setConnectionMode('samples')}
          className={`pb-2.5 px-4 text-xs font-semibold flex items-center gap-2 transition-colors relative cursor-pointer ${
            connectionMode === 'samples' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Sample Databases</span>
          {connectionMode === 'samples' && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-slate-900"></span>
          )}
        </button>
      </div>

      {/* Tab 1: File Upload */}
      {connectionMode === 'file' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Upload Database File</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Supports SQLite binaries (.db, .sqlite, .sqlite3) or standard SQL schema scripts (.sql).
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".sql,.sqlite,.db,.sqlite3"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) processUploadFile(file);
            }}
            className="hidden"
          />

          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-slate-200 hover:border-slate-400 rounded-lg p-8 text-center cursor-pointer transition-colors bg-slate-50/50"
          >
            <div className="w-12 h-12 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 mx-auto mb-3 shadow-xs">
              <Upload className="w-5 h-5" />
            </div>
            <p className="text-xs font-semibold text-slate-800">
              Click to select or drag and drop a database file
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              Chunked upload supported up to 500MB without browser memory pressure
            </p>
          </div>

          {uploadProgress && (
            <div className="space-y-1.5 p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="flex justify-between text-xs text-slate-600 font-mono">
                <span>Chunk {uploadProgress.chunkIndex} / {uploadProgress.totalChunks}</span>
                <span>{uploadProgress.percent}% ({uploadProgress.currentMb}MB / {uploadProgress.totalMb}MB)</span>
              </div>
              <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-slate-900 transition-all duration-150"
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Live Server Credentials */}
      {connectionMode === 'server' && (
        <form onSubmit={handleConnectCredentials} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Database Connection Credentials</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Securely connects over standard TCP with AES-256-GCM credential encryption.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Database Type</label>
              <select
                value={dbType}
                onChange={e => handleEngineChange(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500"
              >
                <option value="postgresql">PostgreSQL</option>
                <option value="mysql">MySQL / MariaDB</option>
                <option value="mongodb">MongoDB</option>
              </select>
            </div>

            {dbType === 'mongodb' && (
              <div className="sm:col-span-2">
                <label className="block text-slate-700 font-medium mb-1">Connection string <span className="text-slate-400 font-normal">(optional - MongoDB Atlas / Compass)</span></label>
                <input
                  type="text"
                  value={connectionString}
                  onChange={e => setConnectionString(e.target.value)}
                  placeholder="mongodb+srv://user:password@cluster.mongodb.net/mydb"
                  className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 font-mono"
                />
                <p className="text-[11px] text-slate-500 mt-1">Leave username and password empty for a local MongoDB without authentication. Atlas requires them (or the connection string).</p>
              </div>
            )}

            <div>
              <label className="block text-slate-700 font-medium mb-1">Host / Server IP</label>
              <input
                type="text"
                required={!(dbType === 'mongodb' && connectionString.trim())}
                value={host}
                onChange={e => setHost(e.target.value)}
                placeholder="localhost"
                className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Port</label>
              <input
                type="number"
                required
                value={port}
                onChange={e => setPort(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Database Name</label>
              <input
                type="text"
                required={!(dbType === 'mongodb' && connectionString.trim())}
                value={database}
                onChange={e => setDatabase(e.target.value)}
                placeholder="production_db"
                className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Username{dbType === 'mongodb' && <span className="text-slate-400 font-normal"> (optional)</span>}</label>
              <input
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder="postgres"
                className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Password{dbType === 'mongodb' && <span className="text-slate-400 font-normal"> (optional)</span>}</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 pr-8 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <input
              type="checkbox"
              id="chk-readonly"
              checked={readOnly}
              onChange={e => setReadOnly(e.target.checked)}
              className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
            />
            <label htmlFor="chk-readonly" className="text-xs text-slate-600 select-none">
              Strict Read-Only Mode (Prohibits modification operations during discovery)
            </label>
          </div>

          <div className="pt-3 border-t border-slate-100 flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Testing & Connecting...' : 'Test & Connect Server'}
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: Sample Databases */}
      {connectionMode === 'samples' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Standard Test Databases</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Explore audits, health scoring, and optimization recommendations with reference schemas.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {samples.map(sample => (
              <div
                key={sample.id}
                className="p-4 rounded-lg border border-slate-200 hover:border-slate-300 transition-colors flex flex-col justify-between space-y-3 bg-slate-50/50"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-mono uppercase">
                      {sample.databaseType}
                    </span>
                    <span className="text-[11px] text-slate-400 font-medium">{sample.category}</span>
                  </div>
                  <h4 className="text-xs font-bold text-slate-900 mt-2">{sample.name}</h4>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">{sample.description}</p>
                </div>

                <button
                  onClick={() => handleLoadSample(sample.id)}
                  disabled={loadingSample}
                  className="w-full py-1.5 px-3 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {loadingSample ? 'Loading Schema...' : 'Load into Workspace'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default ConnectionPage;
