import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Clock,
  Database,
  CheckCheck,
  Download,
  FileCode,
  ChevronDown
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';

export const RecommendationsPage = ({ onNavigateToTab }) => {
  const { activeProject, recommendations, refreshReviewData, refreshSchema, schema, fixInCopy } = useProject();
  const [auditLogs, setAuditLogs] = useState([]);
  const [activeTab, setActiveTab] = useState('recommendations');
  const [processingId, setProcessingId] = useState(null);
  const [isBulkApproving, setIsBulkApproving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [downloadDropdown, setDownloadDropdown] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [actionMessage, setActionMessage] = useState(null);
  const [actionError, setActionError] = useState(null);

  const [selectedAuditDbKey, setSelectedAuditDbKey] = useState('');
  const [availableAuditDatabases, setAvailableAuditDatabases] = useState([]);

  const loadAuditLogs = (dbKey) => {
    if (!activeProject) return;
    api.getAuditLogs(activeProject.id, dbKey)
      .then(res => {
        setAuditLogs(res.auditLogs || []);
        setAvailableAuditDatabases(res.availableDatabases || []);
        if (!selectedAuditDbKey && res.activeDatabaseKey) {
          setSelectedAuditDbKey(res.activeDatabaseKey);
        }
      })
      .catch(console.error);
  };

  useEffect(() => {
    if (activeProject) {
      loadAuditLogs(selectedAuditDbKey || undefined);
    }
  }, [activeProject?.id, selectedAuditDbKey, recommendations]);

  // Runs a fix request inside a copy of the database when the workspace is an original
  const runInCopy = async (scope, ids, setBusy) => {
    setBusy(true);
    setActionMessage(null);
    setActionError(null);
    try {
      const res = await fixInCopy({ scope, ids });
      if (res && onNavigateToTab) onNavigateToTab('beforeafter');
    } catch (err) {
      setActionError(`Could not create the fixed copy: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (rec) => {
    if (!activeProject) return;
    if (!activeProject.fixCopyOf) return runInCopy('recommendations', [rec.id], busy => setProcessingId(busy ? rec.id : null));
    setProcessingId(rec.id);
    setActionMessage(null);
    setActionError(null);
    try {
      await api.approveRecommendation(rec.id, activeProject.id);
      setActionMessage(`Approved & executed on database: "${rec.title}"`);
      await refreshReviewData();
      await refreshSchema();
      loadAuditLogs(selectedAuditDbKey);
      setTimeout(() => setActionMessage(null), 5000);
    } catch (err) {
      setActionError(`Execution failed: ${err.message}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleBatchApprove = async () => {
    if (!activeProject || isBulkApproving) return;
    if (!activeProject.fixCopyOf) return runInCopy('all', [], setIsBulkApproving);

    setIsBulkApproving(true);
    setActionMessage(null);
    setActionError(null);

    try {
      const res = await api.batchApproveRecommendations(activeProject.id);
      const applied = res.results?.applied?.length ?? 0;
      const failed = res.results?.failed?.length ?? 0;
      const skipped = res.results?.skippedAdvisory?.length ?? 0;
      setActionMessage(`Batch complete: ${applied} applied${failed > 0 ? `, ${failed} failed` : ''}${skipped > 0 ? `, ${skipped} advisory skipped for manual review` : ''}.`);
      await refreshReviewData();
      await refreshSchema();
      loadAuditLogs(selectedAuditDbKey);
      setTimeout(() => setActionMessage(null), 6000);
    } catch (err) {
      setActionError(`Batch remediation failed: ${err.message}`);
    } finally {
      setIsBulkApproving(false);
    }
  };

  const handleResetAudit = async () => {
    if (!activeProject || isResetting) return;

    setIsResetting(true);
    setActionMessage(null);
    setActionError(null);

    try {
      const res = await api.resetAudit(activeProject.id);
      setActionMessage(res.message || 'Audit reset complete. All findings re-opened.');
      await refreshReviewData();
      await refreshSchema();
      loadAuditLogs(selectedAuditDbKey);
      setTimeout(() => setActionMessage(null), 6000);
    } catch (err) {
      setActionError(`Reset audit failed: ${err.message}`);
    } finally {
      setIsResetting(false);
    }
  };

  const handleDownloadUpdatedFile = async (format) => {
    if (!activeProject || isExporting) return;
    setIsExporting(true);
    setDownloadDropdown(false);
    try {
      await api.downloadUpdatedDatabaseFile(activeProject.id, format);
      loadAuditLogs(selectedAuditDbKey);
    } catch (err) {
      alert(`Download failed: ${err.message}`);
    } finally {
      setIsExporting(false);
    }
  };

  const hasRealSql = sql => (sql || '').split('\n').some(l => l.trim() && !l.trim().startsWith('--'));

  const handleAcknowledge = async (rec) => {
    if (!activeProject) return;
    setProcessingId(rec.id);
    setActionMessage(null);
    setActionError(null);
    try {
      await api.acknowledgeRecommendation(rec.id, activeProject.id);
      setActionMessage(`Marked as reviewed: "${rec.title}"`);
      await refreshReviewData();
      loadAuditLogs(selectedAuditDbKey);
      setTimeout(() => setActionMessage(null), 5000);
    } catch (err) {
      setActionError(`Review failed: ${err.message}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (rec) => {
    if (!activeProject) return;
    setProcessingId(rec.id);
    setActionMessage(null);
    setActionError(null);
    try {
      await api.rejectRecommendation(rec.id, activeProject.id, 'User rejected in Approval Center');
      setActionMessage(`Rejected recommendation: "${rec.title}"`);
      await refreshReviewData();
      await refreshSchema();
      loadAuditLogs(selectedAuditDbKey);
      setTimeout(() => setActionMessage(null), 5000);
    } catch (err) {
      setActionError(`Reject failed: ${err.message}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleRollback = async (rec) => {
    if (!activeProject) return;
    setProcessingId(rec.id);
    setActionMessage(null);
    setActionError(null);
    try {
      await api.rollbackRecommendation(rec.id, activeProject.id);
      setActionMessage(`Rollback executed for: "${rec.title}"`);
      await refreshReviewData();
      await refreshSchema();
      loadAuditLogs(selectedAuditDbKey);
      setTimeout(() => setActionMessage(null), 5000);
    } catch (err) {
      setActionError(`Rollback failed: ${err.message}`);
    } finally {
      setProcessingId(null);
    }
  };

  const pendingRecs = (recommendations || []).filter(r => ['PENDING', 'FAILED', 'ROLLED_BACK'].includes(r.status));
  const appliedRecs = (recommendations || []).filter(r => r.status === 'APPLIED');

  const activeDbName =
    schema?.databaseName ||
    activeProject?.connectionConfig?.name ||
    activeProject?.databaseType ||
    'Active Database';

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">Remediation &amp; Approval Center</h1>
            <span className="text-[11px] font-mono text-slate-500">
              &bull; {activeDbName}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Review recommendations, validate DDL safety checks, and inspect immutable audit records.
          </p>
        </div>

        {/* Tab Toggle & Export */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              onClick={() => setDownloadDropdown(!downloadDropdown)}
              disabled={isExporting}
              className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              <span>{isExporting ? 'Exporting...' : 'Export DB'}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>

            {downloadDropdown && (
              <div className="absolute right-0 mt-1 w-56 rounded-md bg-white border border-slate-200 shadow-lg z-30 p-1 space-y-0.5 text-xs">
                <button
                  onClick={() => handleDownloadUpdatedFile('sqlite')}
                  className="w-full text-left p-2 rounded hover:bg-slate-50 text-slate-800 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5 text-slate-600" />
                  <div>
                    <div className="font-semibold text-slate-800">SQLite Database (.sqlite)</div>
                    <div className="text-[10px] text-slate-500">Binary database file</div>
                  </div>
                </button>
                <button
                  onClick={() => handleDownloadUpdatedFile('sql')}
                  className="w-full text-left p-2 rounded hover:bg-slate-50 text-slate-800 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <FileCode className="w-3.5 h-3.5 text-slate-600" />
                  <div>
                    <div className="font-semibold text-slate-800">SQL Script (.sql)</div>
                    <div className="text-[10px] text-slate-500">DDL script with fixes</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200">
            <button
              onClick={() => setActiveTab('recommendations')}
              className={`px-3 py-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'recommendations' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Recommendations ({recommendations.length})
            </button>
            <button
              onClick={() => setActiveTab('audit')}
              className={`px-3 py-1 rounded text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3 h-3 text-slate-500" />
              Audit Log ({auditLogs.length})
            </button>
          </div>
        </div>
      </div>

      {actionMessage && (
        <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionMessage}</span>
          </div>
          <button onClick={() => setActionMessage(null)} className="underline text-[11px]">Dismiss</button>
        </div>
      )}

      {actionError && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button onClick={() => setActionError(null)} className="underline text-[11px]">Dismiss</button>
        </div>
      )}

      {/* Tab: Recommendations */}
      {activeTab === 'recommendations' && (
        <div className="space-y-4">
          <div className="p-4 rounded-lg bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-slate-700" />
                <span>Verified Remediation Suite</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {pendingRecs.length} pending recommendations awaiting verification or execution.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleResetAudit}
                disabled={isResetting || isBulkApproving}
                className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} />
                <span>Reset</span>
              </button>
              <button
                onClick={handleBatchApprove}
                disabled={isBulkApproving || pendingRecs.length === 0}
                className="px-3.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{isBulkApproving ? 'Executing...' : `${activeProject?.fixCopyOf ? 'Fix All' : 'Fix All in a Copy'} (${pendingRecs.length})`}</span>
              </button>
            </div>
          </div>

          {recommendations.length === 0 ? (
            <div className="p-12 text-center text-slate-500 bg-white border border-slate-200 rounded-lg">
              <CheckCircle2 className="w-8 h-8 text-slate-400 mx-auto mb-2 opacity-70" />
              <p className="text-sm font-bold text-slate-800">No Recommendations Available</p>
              <p className="text-xs text-slate-500 mt-0.5">Run an audit review first to generate actionable remediations.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {recommendations.map(rec => {
                const isPending = ['PENDING', 'FAILED', 'ROLLED_BACK'].includes(rec.status);
                const isAdvisory = !hasRealSql(rec.proposedOperation);
                const isApplied = rec.status === 'APPLIED';
                const isRejected = rec.status === 'REJECTED';
                const isBusy = processingId === rec.id;

                return (
                  <div
                    key={rec.id}
                    className={`bg-white border rounded-lg p-5 space-y-3.5 shadow-xs transition-all ${
                      isApplied ? 'border-emerald-200 bg-emerald-50/20' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className={`text-[10px] font-bold font-mono px-2 py-0.5 rounded border ${
                            rec.risk === 'HIGH'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : rec.risk === 'MEDIUM'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}>
                            RISK: {rec.risk}
                          </span>
                          <span className={`text-[10px] font-bold font-mono px-2 py-0.5 rounded border ${
                            isApplied || rec.status === 'ACKNOWLEDGED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : isRejected
                              ? 'bg-slate-100 text-slate-600 border-slate-200'
                              : rec.status === 'FAILED'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}>
                            {rec.status}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 mt-1.5">{rec.title}</h3>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isPending && (
                          <>
                            <button
                              onClick={() => handleReject(rec)}
                              disabled={isBusy}
                              className="px-2.5 py-1 rounded bg-white hover:bg-slate-50 text-slate-600 border border-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Reject
                            </button>
                            {isAdvisory ? (
                              <button
                                onClick={() => handleAcknowledge(rec)}
                                disabled={isBusy}
                                className="px-3.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                title="Advisory guidance - no automatic SQL. Mark when handled manually."
                              >
                                {isBusy ? 'Saving...' : 'Mark as Reviewed'}
                              </button>
                            ) : (
                              <button
                                onClick={() => handleApprove(rec)}
                                disabled={isBusy}
                                className="px-3.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {isBusy ? 'Applying...' : rec.status === 'ROLLED_BACK' ? 'Re-apply' : activeProject?.fixCopyOf ? 'Approve & Execute' : 'Fix in a Copy'}
                              </button>
                            )}
                          </>
                        )}
                        {isApplied && (
                          <button
                            onClick={() => handleRollback(rec)}
                            disabled={isBusy}
                            className="px-3 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? 'Rolling back...' : 'Rollback Fix'}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-md border border-slate-200">
                      <div>
                        <span className="font-bold text-slate-700 uppercase text-[10px] block mb-0.5">Problem Diagnosis</span>
                        <p className="text-slate-600 leading-relaxed">{rec.problem}</p>
                      </div>
                      <div>
                        <span className="font-bold text-slate-700 uppercase text-[10px] block mb-0.5">Expected Impact</span>
                        <p className="text-slate-600 leading-relaxed">{rec.expectedImpact}</p>
                      </div>
                    </div>

                    {rec.proposedOperation && (
                      <div className="space-y-1">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Proposed SQL Operation</span>
                        <pre className="p-3 rounded-md bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                          {rec.proposedOperation}
                        </pre>
                      </div>
                    )}

                    {rec.errorMessage && (
                      <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                        <span className="font-bold">Execution Error: </span>
                        {rec.errorMessage}
                      </div>
                    )}

                    {rec.appliedResult && (
                      <div className="p-2.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
                        <span className="font-bold">Verified Result: </span>
                        {rec.appliedResult}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab: Audit Log */}
      {activeTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Audit Log Trail</h3>
              <p className="text-xs text-slate-500">Chronological history of schema changes, fixes, and queries.</p>
            </div>
            <span className="text-xs text-slate-400 font-mono">{auditLogs.length} events logged</span>
          </div>

          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-xs">
              No audit records logged yet for this database.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Timestamp</th>
                    <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Action</th>
                    <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Target</th>
                    <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Details</th>
                    <th className="p-2.5 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                  {auditLogs.map(log => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="p-2.5 text-slate-500 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="p-2.5 font-semibold text-slate-800">{log.action}</td>
                      <td className="p-2.5 text-slate-600 truncate max-w-xs">{log.targetObject}</td>
                      <td className="p-2.5 text-slate-600 truncate max-w-sm">{log.details}</td>
                      <td className="p-2.5">
                        <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                          log.result === 'SUCCESS' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}>
                          {log.result}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RecommendationsPage;
