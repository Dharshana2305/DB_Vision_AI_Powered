import React, { useState } from 'react';
import {
  AlertTriangle,
  Search,
  Filter,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Save,
  RotateCcw,
  CheckCircle2,
  Wrench,
  Download,
  Database,
  FileCode,
  CheckCheck,
  ClipboardCheck
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';
import { SeverityBadge } from '../components/SeverityBadge.jsx';
import { api } from '../api.js';

export const FindingsPage = ({ onNavigateToTab }) => {
  const { activeProject, latestReview, refreshReviewData, refreshSchema, fixInCopy } = useProject();

  const [search, setSearch] = useState('');
  const [selectedSeverity, setSelectedSeverity] = useState('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [expandedId, setExpandedId] = useState(null);
  const [notesState, setNotesState] = useState({});
  const [savingNote, setSavingNote] = useState(null);
  const [applyingFixId, setApplyingFixId] = useState(null);
  const [isBulkFixing, setIsBulkFixing] = useState(false);
  const [isBulkApproving, setIsBulkApproving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [downloadDropdown, setDownloadDropdown] = useState(false);
  const [actionFeedback, setActionFeedback] = useState(null);
  const [isResetting, setIsResetting] = useState(false);

  const findings = latestReview?.findings || [];
  const CLOSED = ['APPLIED', 'ACKNOWLEDGED', 'REJECTED', 'DISMISSED'];
  const hasRealSql = sql => (sql || '').split('\n').some(l => l.trim() && !l.trim().startsWith('--'));

  // Runs a fix request inside a copy of the database when the workspace is an original
  const runInCopy = async (scope, ids, setBusy) => {
    setBusy(true);
    setActionFeedback(null);
    try {
      const res = await fixInCopy({ scope, ids });
      if (res && onNavigateToTab) onNavigateToTab('beforeafter');
    } catch (err) {
      setActionFeedback({ type: 'error', message: `Could not create the fixed copy: ${err.message}` });
    } finally {
      setBusy(false);
    }
  };

  const handleApproveAll = async () => {
    if (!activeProject || isBulkApproving) return;
    if (!activeProject.fixCopyOf) return runInCopy('all', [], setIsBulkApproving);

    setIsBulkApproving(true);
    setActionFeedback(null);
    try {
      const res = await api.approveAllRecommendations(activeProject.id);
      const appliedCount = res.results?.applied?.length ?? res.count ?? 0;
      const failedCount = res.results?.failed?.length ?? res.failedCount ?? 0;
      setActionFeedback({
        type: 'success',
        message: `Batch complete: ${appliedCount} applied successfully${failedCount > 0 ? `, ${failedCount} failed or required manual changes` : ''}.`
      });
      await refreshReviewData();
      await refreshSchema();
    } catch (err) {
      setActionFeedback({ type: 'error', message: `Batch approval failed: ${err.message}` });
    } finally {
      setIsBulkApproving(false);
    }
  };

  const handleFixAll = async () => {
    if (!activeProject || isBulkFixing) return;
    if (!activeProject.fixCopyOf) return runInCopy('all', [], setIsBulkFixing);

    setIsBulkFixing(true);
    setActionFeedback(null);
    try {
      const res = await api.fixAllFindingsAndFlaws(activeProject.id);
      const appliedCount = res.results?.applied?.length ?? res.appliedCount ?? 0;
      setActionFeedback({ type: 'success', message: `Remediation batch complete: ${appliedCount} verified modifications executed.` });
      await refreshReviewData();
      await refreshSchema();
    } catch (err) {
      setActionFeedback({ type: 'error', message: `Remediation failed: ${err.message}` });
    } finally {
      setIsBulkFixing(false);
    }
  };

  const handleResetAudit = async () => {
    if (!activeProject || isResetting) return;

    setIsResetting(true);
    setActionFeedback(null);
    try {
      const res = await api.resetAudit(activeProject.id);
      setActionFeedback({ type: 'success', message: res.message || 'Audit reset complete.' });
      await refreshReviewData();
      await refreshSchema();
    } catch (err) {
      setActionFeedback({ type: 'error', message: `Reset failed: ${err.message}` });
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
    } catch (err) {
      alert(`Download failed: ${err.message}`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleSaveNote = async (findingId) => {
    setSavingNote(findingId);
    try {
      const note = notesState[findingId] ?? '';
      await api.updateFinding(findingId, { notes: note }, activeProject?.id);
      await refreshReviewData();
    } catch (err) {
      console.error('Failed to save note:', err);
    } finally {
      setSavingNote(null);
    }
  };

  const handleAcknowledge = async (f, status) => {
    if (!activeProject || applyingFixId) return;
    setApplyingFixId(f.id);
    setActionFeedback(null);
    try {
      await api.updateFinding(f.id, { status, notes: notesState[f.id] ?? f.notes }, activeProject.id);
      setActionFeedback({ type: 'success', message: status === 'OPEN' ? `Re-opened "${f.title}".` : `Marked "${f.title}" as reviewed.` });
      await refreshReviewData();
      setTimeout(() => setActionFeedback(null), 4000);
    } catch (err) {
      setActionFeedback({ type: 'error', message: err.message });
    } finally {
      setApplyingFixId(null);
    }
  };

  const handleApplyFix = async (f) => {
    if (!activeProject || applyingFixId) return;
    if (!activeProject.fixCopyOf) return runInCopy('findings', [f.id], busy => setApplyingFixId(busy ? f.id : null));
    setApplyingFixId(f.id);
    setActionFeedback(null);
    try {
      const res = await api.applyFindingFix(f.id, activeProject.id);
      setActionFeedback({ type: 'success', message: res.message || `Applied fix for "${f.title}".` });
      await refreshReviewData();
      await refreshSchema();
      setTimeout(() => setActionFeedback(null), 5000);
    } catch (err) {
      setActionFeedback({ type: 'error', message: err.message || 'Failed to apply fix on database' });
    } finally {
      setApplyingFixId(null);
    }
  };

  const handleRollbackFix = async (f) => {
    if (!activeProject || applyingFixId) return;
    setApplyingFixId(f.id);
    setActionFeedback(null);
    try {
      const res = await api.rollbackFindingFix(f.id, activeProject.id);
      setActionFeedback({ type: 'success', message: res.message || `Rolled back fix for "${f.title}".` });
      await refreshReviewData();
      await refreshSchema();
      setTimeout(() => setActionFeedback(null), 5000);
    } catch (err) {
      setActionFeedback({ type: 'error', message: err.message || 'Failed to rollback fix on database' });
    } finally {
      setApplyingFixId(null);
    }
  };

  const filtered = findings.filter(f => {
    if (selectedSeverity !== 'ALL' && f.severity !== selectedSeverity) return false;
    if (selectedCategory !== 'ALL' && f.category !== selectedCategory) return false;
    if (selectedStatus === 'OPEN' && CLOSED.includes(f.status)) return false;
    if (selectedStatus === 'APPLIED' && !CLOSED.includes(f.status)) return false;
    if (search) {
      const term = search.toLowerCase();
      return (
        f.title?.toLowerCase().includes(term) ||
        f.description?.toLowerCase().includes(term) ||
        f.databaseObject?.toLowerCase().includes(term) ||
        f.table?.toLowerCase().includes(term)
      );
    }
    return true;
  });

  const appliedCount = findings.filter(f => f.status === 'APPLIED').length;
  const closedCount = findings.filter(f => CLOSED.includes(f.status)).length;
  const openCount = findings.length - closedCount;
  // Every open finding can be handled: SQL / MongoDB fixes are executed, advisory ones are recorded as policy
  const fixableOpen = findings.filter(f => !CLOSED.includes(f.status)).length;

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <span>Audit Findings &amp; Flaws</span>
            {appliedCount > 0 && (
              <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold font-mono">
                {appliedCount} Fixed
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {openCount} open issues &bull; {closedCount} resolved across active database
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleResetAudit}
            disabled={isResetting || isBulkFixing || isBulkApproving}
            className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            title="Reset audit and re-scan flaws"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} />
            <span>{isResetting ? 'Resetting...' : 'Re-Scan'}</span>
          </button>

          <button
            onClick={handleApproveAll}
            disabled={isBulkApproving || isBulkFixing || isResetting || fixableOpen === 0}
            className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title="Batch execute validated remediations"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>{isBulkApproving ? 'Executing...' : fixableOpen > 0 ? `${activeProject?.fixCopyOf ? 'Fix All Open' : 'Fix All in a Copy'} (${fixableOpen})` : 'Apply Fixes'}</span>
          </button>

          {/* Export Dropdown */}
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
                    <div className="font-semibold">Download SQLite (.sqlite)</div>
                    <div className="text-[10px] text-slate-500">Binary database file</div>
                  </div>
                </button>
                <button
                  onClick={() => handleDownloadUpdatedFile('sql')}
                  className="w-full text-left p-2 rounded hover:bg-slate-50 text-slate-800 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <FileCode className="w-3.5 h-3.5 text-slate-600" />
                  <div>
                    <div className="font-semibold">Download SQL (.sql)</div>
                    <div className="text-[10px] text-slate-500">DDL &amp; Data dump</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Action Notification Banner */}
      {actionFeedback && (
        <div
          className={`p-3 rounded-md border text-xs flex items-center justify-between ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="font-medium">{actionFeedback.message}</span>
          </div>
          <button
            onClick={() => setActionFeedback(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Search by issue title, table, or column..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 rounded-md bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <span>Severity:</span>
            <select
              value={selectedSeverity}
              onChange={e => setSelectedSeverity(e.target.value)}
              className="bg-white border border-slate-300 text-xs text-slate-800 px-2.5 py-1 rounded-md focus:outline-none focus:border-slate-500"
            >
              <option value="ALL">All Severities</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
              <option value="INFO">INFO</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <span>Category:</span>
            <select
              value={selectedCategory}
              onChange={e => setSelectedCategory(e.target.value)}
              className="bg-white border border-slate-300 text-xs text-slate-800 px-2.5 py-1 rounded-md focus:outline-none focus:border-slate-500"
            >
              <option value="ALL">All Categories</option>
              <option value="security">Security</option>
              <option value="performance">Performance &amp; Indexes</option>
              <option value="schemaDesign">Schema Design</option>
              <option value="dataQuality">Data Quality</option>
              <option value="maintainability">Maintainability</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <span>Status:</span>
            <select
              value={selectedStatus}
              onChange={e => setSelectedStatus(e.target.value)}
              className="bg-white border border-slate-300 text-xs text-slate-800 px-2.5 py-1 rounded-md focus:outline-none focus:border-slate-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="OPEN">Open Issues</option>
              <option value="APPLIED">Fixed / Reviewed</option>
            </select>
          </div>
        </div>
      </div>

      {/* Findings List */}
      {filtered.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white border border-slate-200 rounded-lg shadow-xs">
          <CheckCircle className="w-8 h-8 text-emerald-600 mx-auto mb-2 opacity-80" />
          <p className="text-sm font-semibold text-slate-800">No matching findings</p>
          <p className="text-xs text-slate-500 mt-1">Try adjusting your search terms or filters.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map(f => {
            const isExpanded = expandedId === f.id;
            const currentNote = notesState[f.id] ?? f.notes ?? '';
            const isFixed = f.status === 'APPLIED';
            const isReviewed = f.status === 'ACKNOWLEDGED';
            const hasFixSql = hasRealSql(f.suggestedFix);
            const isBusy = applyingFixId === f.id;

            return (
              <div
                key={f.id}
                className={`border rounded-lg overflow-hidden transition-all bg-white shadow-xs ${
                  isFixed ? 'border-emerald-200' : 'border-slate-200'
                }`}
              >
                {/* Header Row */}
                <div
                  onClick={() => setExpandedId(isExpanded ? null : f.id)}
                  className="p-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50 select-none"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <SeverityBadge severity={f.severity} size="sm" />
                    <div className="truncate">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900 truncate">{f.title}</span>
                        <span className="text-[11px] font-mono text-slate-500">[{f.databaseObject}]</span>
                        {(isFixed || isReviewed) && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold font-mono">
                            {isFixed ? '✓ FIXED' : '✓ REVIEWED'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{f.description}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="hidden sm:flex flex-col text-right">
                      <span className="text-[10px] text-slate-400 uppercase font-mono">{f.category}</span>
                      <span className="text-[11px] text-slate-700 font-mono font-medium">Confidence: {f.confidence || 0}%</span>
                    </div>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                </div>

                {/* Expanded Details Body */}
                {isExpanded && (
                  <div className="p-4 border-t border-slate-100 bg-slate-50/50 space-y-3.5 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white p-3 rounded-md border border-slate-200">
                      <div>
                        <span className="text-[10px] text-slate-500 uppercase block">Severity / Risk</span>
                        <span className="font-mono font-bold text-slate-900">{f.severity} / {f.risk || 'LOW'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 uppercase block">Category</span>
                        <span className="font-mono font-bold text-slate-900 capitalize">{f.category}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 uppercase block">Confidence</span>
                        <span className="font-mono font-bold text-emerald-700">{f.confidence || 0}%</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 uppercase block">Fix Status</span>
                        <span className={`font-mono font-bold ${isFixed ? 'text-emerald-700' : f.safeToApplyAuto ? 'text-blue-700' : 'text-amber-700'}`}>
                          {isFixed ? 'APPLIED (Fixed)' : isReviewed ? 'REVIEWED (manual)' : f.safeToApplyAuto ? 'VALIDATED DDL' : 'ADVISORY GUIDANCE'}
                        </span>
                      </div>
                    </div>

                    {/* Why It Matters */}
                    <div>
                      <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px] mb-1">
                        Impact Analysis:
                      </h4>
                      <p className="text-slate-700 leading-relaxed bg-white p-3 rounded-md border border-slate-200">
                        {f.whyItMatters || f.description}
                      </p>
                    </div>

                    {/* Recommendation */}
                    <div>
                      <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px] mb-1">
                        Recommended Remediation:
                      </h4>
                      <p className="text-slate-700 leading-relaxed bg-white p-3 rounded-md border border-slate-200">
                        {f.recommendation}
                      </p>
                    </div>

                    {/* Action & Fix Section */}
                    <div className="p-3.5 rounded-md bg-white border border-slate-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <Wrench className="w-4 h-4 text-slate-600" />
                          <span>Remediation SQL &amp; Execution</span>
                        </div>
                        {isFixed && (
                          <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Applied to Database
                          </span>
                        )}
                      </div>

                      {f.suggestedFix && (
                        <pre className="p-3 rounded-md bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                          {f.suggestedFix}
                        </pre>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] text-slate-500">
                          {hasFixSql ? 'Validated database modification' : 'Architectural guidance requiring manual review'}
                        </span>

                        <div className="flex items-center gap-2">
                          {isFixed ? (
                            <button
                              onClick={() => handleRollbackFix(f)}
                              disabled={isBusy}
                              className="px-3 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {isBusy ? 'Rolling back...' : 'Rollback Fix'}
                            </button>
                          ) : isReviewed ? (
                            <button
                              onClick={() => handleAcknowledge(f, 'OPEN')}
                              disabled={isBusy}
                              className="px-3 py-1 rounded bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-semibold text-xs cursor-pointer disabled:opacity-50"
                            >
                              Re-open
                            </button>
                          ) : (
                            <>
                            {!hasFixSql && (
                              <button
                                onClick={() => handleAcknowledge(f, 'ACKNOWLEDGED')}
                                disabled={isBusy}
                                className="px-3 py-1 rounded bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-semibold text-xs cursor-pointer disabled:opacity-50 flex items-center gap-1"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" />
                                Mark as Reviewed
                              </button>
                            )}
                            <button
                              onClick={() => handleApplyFix(f)}
                              disabled={isBusy}
                              className="px-3 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {isBusy ? 'Applying...' : (activeProject?.fixCopyOf ? (hasFixSql ? 'Apply Fix to DB' : 'Record Policy') : 'Fix in a Copy')}
                            </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Developer Notes */}
                    <div className="pt-2">
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Engineer Audit Notes:
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={currentNote}
                          onChange={e => setNotesState({ ...notesState, [f.id]: e.target.value })}
                          placeholder="Add team context, exception rationale, or audit ticket reference..."
                          className="flex-1 px-3 py-1.5 rounded-md bg-white border border-slate-300 text-slate-900 text-xs focus:outline-none focus:border-slate-500"
                        />
                        <button
                          onClick={() => handleSaveNote(f.id)}
                          disabled={savingNote === f.id}
                          className="px-3 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{savingNote === f.id ? 'Saving...' : 'Save'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default FindingsPage;
