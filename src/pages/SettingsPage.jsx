import React, { useState, useEffect } from 'react';
import { Cpu, Shield, CheckCircle2, AlertCircle, RefreshCw, Server } from 'lucide-react';
import { api } from '../api.js';

const card = 'bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs';
const input = 'w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500 font-mono';

export const SettingsPage = () => {
  const [settings, setSettings] = useState(null);
  const [diagnostics, setDiagnostics] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [notice, setNotice] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const load = async () => {
    try {
      const [s, d] = await Promise.all([api.getSettings(), api.getDiagnostics().catch(() => null)]);
      setSettings(s.settings);
      setDiagnostics(d?.diagnostics || d || null);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async e => {
    e.preventDefault();
    if (!settings || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.updateSettings({
        ollamaBaseUrl: settings.ollamaBaseUrl,
        ollamaModel: settings.ollamaModel,
        maskPIIBeforeAI: settings.maskPIIBeforeAI !== false,
        strictFalsePositiveFiltering: settings.strictFalsePositiveFiltering !== false
      });
      setSettings(res.settings);
      setNotice({ type: 'success', text: res.envSync?.synced ? 'Configuration saved and synced to the .env file.' : 'Configuration saved (the .env file could not be updated automatically).' });
      api.getDiagnostics().then(d => setDiagnostics(d?.diagnostics || d)).catch(() => {});
      setTimeout(() => setNotice(null), 4000);
    } catch (err) {
      setNotice({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await api.testOllama(settings.ollamaBaseUrl));
    } catch (err) {
      setTestResult({ success: false, message: err.message });
    } finally {
      setTesting(false);
    }
  };

  if (loadError) {
    return <div className="p-8 text-center text-rose-700 text-xs">Could not load configuration: {loadError}</div>;
  }
  if (!settings) {
    return <div className="p-8 text-center text-slate-500 text-xs">Loading configuration...</div>;
  }

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">AI &amp; System Configuration</h1>
        <p className="text-xs text-slate-500 mt-0.5">Configure the local Ollama endpoint, PII masking and view system diagnostics.</p>
      </div>

      {notice && (
        <div className={`p-3 rounded-md border text-xs flex items-center gap-2 ${notice.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          {notice.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{notice.type === 'error' ? `Save error: ${notice.text}` : notice.text}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        <div className={card}>
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Cpu className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">Local AI &amp; Ollama</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1.5 block">
              <span className="block text-slate-600 font-medium">Ollama Base URL</span>
              <input type="text" value={settings.ollamaBaseUrl || ''} onChange={e => setSettings({ ...settings, ollamaBaseUrl: e.target.value })} placeholder="http://localhost:11434" className={input} />
            </label>
            <label className="space-y-1.5 block">
              <span className="block text-slate-600 font-medium">Model</span>
              <input type="text" value={settings.ollamaModel || ''} onChange={e => setSettings({ ...settings, ollamaModel: e.target.value })} placeholder="llama3.2:3b" className={input} />
            </label>
          </div>
          <div className="pt-1 flex flex-wrap items-center gap-3">
            <button type="button" onClick={handleTest} disabled={testing} className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              <span>{testing ? 'Testing...' : 'Test Connection'}</span>
            </button>
            {testResult && (
              <div className={`text-xs flex items-start gap-1.5 font-medium ${testResult.success ? 'text-emerald-700' : 'text-amber-700'}`}>
                {testResult.success ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-500">If Ollama is offline the Copilot still answers using the built-in rule engine.</p>
        </div>

        <div className={card}>
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Shield className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">Security &amp; PII</h2>
          </div>
          <div className="space-y-3 text-xs">
            <label className="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" checked={settings.maskPIIBeforeAI !== false} onChange={e => setSettings({ ...settings, maskPIIBeforeAI: e.target.checked })} className="w-4 h-4 mt-0.5" />
              <div>
                <span className="font-medium text-slate-900">Mask PII before sending to the local model</span>
                <p className="text-[11px] text-slate-500">Masks emails, phone numbers, card numbers and SSNs in chat prompts.</p>
              </div>
            </label>
            <label className="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" checked={settings.strictFalsePositiveFiltering !== false} onChange={e => setSettings({ ...settings, strictFalsePositiveFiltering: e.target.checked })} className="w-4 h-4 mt-0.5" />
              <div>
                <span className="font-medium text-slate-900">Strict false-positive filtering</span>
                <p className="text-[11px] text-slate-500">Inspect hash formats (e.g. bcrypt) before flagging credential columns.</p>
              </div>
            </label>
          </div>
        </div>

        <div className={card}>
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Server className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">System Diagnostics</h2>
          </div>
          {diagnostics ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
              {[
                ['Node.js', diagnostics.nodeVersion],
                ['Memory', `${diagnostics.memoryUsageMB} MB`],
                ['Ollama', diagnostics.ollamaReachable ? 'CONNECTED' : 'OFFLINE'],
                ['Workspaces', diagnostics.activeProjectsCount]
              ].map(([k, v]) => (
                <div key={k} className="p-3 rounded-md bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 block">{k}</span>
                  <span className={`font-bold mt-0.5 block ${k === 'Ollama' ? (diagnostics.ollamaReachable ? 'text-emerald-700' : 'text-amber-700') : 'text-slate-900'}`}>{v}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">Diagnostics unavailable.</p>
          )}
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="px-5 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer disabled:opacity-50">
            {saving ? 'Saving...' : 'Save Configuration'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default SettingsPage;
