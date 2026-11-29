import React, { useState, useEffect } from 'react';
import {
  Database,
  ChevronDown,
  Cpu,
  Plus,
  LogOut,
  FolderOpen
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';

export const Navbar = ({ onOpenNewProjectModal, onNavigateToTab }) => {
  const { user, logout } = useAuth();
  const { projects, activeProject, selectProject } = useProject();
  const [projectDropdownOpen, setProjectDropdownOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState('checking');
  const [modelName, setModelName] = useState('llama3.2:3b');

  useEffect(() => {
    api.getSettings()
      .then(res => {
        setModelName(res.settings?.ollamaModel || 'llama3.2:3b');
        return api.testOllama(res.settings?.ollamaBaseUrl);
      })
      .then(res => {
        setOllamaStatus(res?.health?.available ? 'online' : 'offline');
      })
      .catch(() => {
        setOllamaStatus('offline');
      });
  }, []);

  return (
    <header className="h-14 border-b border-slate-200 bg-white sticky top-0 z-40 px-4 sm:px-6 flex items-center justify-between select-none">
      {/* Brand & Workspace */}
      <div className="flex items-center gap-5">
        <div
          onClick={() => onNavigateToTab('dashboard')}
          className="flex items-center gap-2.5 cursor-pointer group"
        >
          <div className="w-8 h-8 rounded-md bg-slate-900 flex items-center justify-center text-white">
            <Database className="w-4 h-4" />
          </div>
          <div>
            <span className="font-semibold text-slate-900 text-sm tracking-tight">
              DB Vision
            </span>
            <span className="hidden sm:inline text-xs text-slate-500 ml-2 font-normal">
              Database Reviewer & Optimizer
            </span>
          </div>
        </div>

        <div className="h-4 w-px bg-slate-200 hidden sm:block" />

        {/* Workspace Dropdown */}
        <div className="relative">
          <button
            id="btn-project-selector"
            onClick={() => setProjectDropdownOpen(!projectDropdownOpen)}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-xs text-slate-800 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
            <span className="font-medium max-w-[140px] truncate">
              {activeProject ? activeProject.name : 'Select Workspace'}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-500" />
          </button>

          {projectDropdownOpen && (
            <div
              className="absolute left-0 mt-1.5 w-64 rounded-md bg-white border border-slate-200 shadow-lg p-1 z-50"
              onMouseLeave={() => setProjectDropdownOpen(false)}
            >
              <div className="px-2.5 py-1.5 text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                Workspaces ({projects.length})
              </div>
              <div className="max-h-52 overflow-y-auto space-y-0.5 my-0.5">
                {projects.map(p => (
                  <button
                    key={p.id}
                    onClick={() => {
                      selectProject(p);
                      setProjectDropdownOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between transition-colors ${
                      activeProject?.id === p.id
                        ? 'bg-slate-100 text-slate-900 font-semibold'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="text-[10px] text-slate-500 uppercase font-mono">{p.databaseType}</span>
                  </button>
                ))}
              </div>
              <div className="pt-1 border-t border-slate-100 mt-1">
                <button
                  onClick={() => {
                    setProjectDropdownOpen(false);
                    onOpenNewProjectModal();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-xs text-blue-600 hover:bg-blue-50 transition-colors font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Workspace
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-2.5">
        {/* Database Status */}
        {activeProject && (
          <button
            onClick={() => onNavigateToTab('connection')}
            className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-xs text-slate-700 hover:bg-slate-200/70 transition-colors"
            title="Database Connection Status"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                activeProject.connectionStatus === 'CONNECTED' ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span className="font-mono text-[11px]">
              {activeProject.connectionConfig?.name || activeProject.databaseType.toUpperCase()}
            </span>
          </button>
        )}

        {/* AI Engine Status */}
        <button
          onClick={() => onNavigateToTab('settings')}
          className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-xs text-slate-600 hover:bg-slate-200/70 transition-colors"
          title={`Ollama Engine: ${ollamaStatus === 'online' ? `Connected (${modelName})` : 'Offline / Deterministic Fallback'}`}
        >
          <Cpu className={`w-3.5 h-3.5 ${ollamaStatus === 'online' ? 'text-emerald-600' : 'text-slate-500'}`} />
          <span className="text-[11px]">
            {ollamaStatus === 'online' ? `Ollama: ${modelName}` : 'Local AI Engine'}
          </span>
        </button>

        {/* User Profile dropdown */}
        {user && (
          <div className="relative">
            <button
              id="btn-user-profile"
              onClick={() => setUserDropdownOpen(!userDropdownOpen)}
              className="flex items-center gap-1.5 p-1 rounded-md hover:bg-slate-100 transition-colors text-slate-700"
            >
              <div className="w-7 h-7 rounded-full bg-slate-200 border border-slate-300 flex items-center justify-center text-xs font-semibold text-slate-700">
                {user.name ? user.name.charAt(0).toUpperCase() : 'U'}
              </div>
              <ChevronDown className="w-3 h-3 text-slate-500" />
            </button>

            {userDropdownOpen && (
              <div
                className="absolute right-0 mt-1.5 w-52 rounded-md bg-white border border-slate-200 shadow-lg p-1 z-50"
                onMouseLeave={() => setUserDropdownOpen(false)}
              >
                <div className="px-3 py-2 border-b border-slate-100">
                  <p className="text-xs font-semibold text-slate-800 truncate">{user.name}</p>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">{user.email}</p>
                </div>
                <div className="py-1">
                  <button
                    onClick={() => {
                      setUserDropdownOpen(false);
                      onNavigateToTab('settings');
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 rounded"
                  >
                    Settings & Models
                  </button>
                  <button
                    onClick={() => {
                      setUserDropdownOpen(false);
                      logout();
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs text-rose-600 hover:bg-rose-50 rounded flex items-center gap-2 mt-0.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
};

export default Navbar;
