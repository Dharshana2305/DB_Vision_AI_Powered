import React from 'react';
import {
  LayoutDashboard,
  Database,
  Search,
  Activity,
  AlertTriangle,
  GitGraph,
  CheckCircle,
  Terminal,
  MessageSquare,
  ShieldCheck,
  FileText,
  Settings,
  FolderKanban,
  GitCompareArrows,
  ArrowRightLeft
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';

export const SidebarNav = ({ activeTab, onTabChange }) => {
  const { latestReview, recommendations } = useProject();

  const totalFindings = latestReview?.findings?.length || 0;
  const criticalFindings = latestReview?.findings?.filter(f => f.severity === 'CRITICAL')?.length || 0;
  const pendingRecs = recommendations?.filter(r => r.status === 'PENDING')?.length || 0;

  const navSections = [
    {
      group: 'Workspace & Database',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'projects', label: 'Workspaces', icon: FolderKanban },
        { id: 'connection', label: 'Connect Database', icon: Database },
        { id: 'migration', label: 'Convert Database', icon: ArrowRightLeft }
      ]
    },
    {
      group: 'Audit & Health',
      items: [
        { id: 'review', label: 'Audit & Review', icon: Search },
        { id: 'health', label: 'Health Score', icon: Activity },
        { id: 'beforeafter', label: 'Before vs After', icon: GitCompareArrows },
        {
          id: 'findings',
          label: 'Findings & Flaws',
          icon: AlertTriangle,
          badge: totalFindings > 0 ? String(totalFindings) : undefined,
          badgeColor: criticalFindings > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-200 text-slate-700'
        },
        { id: 'erdiagram', label: 'Interactive ERD', icon: GitGraph },
        { id: 'quality', label: 'Data Quality Profiler', icon: CheckCircle }
      ]
    },
    {
      group: 'Optimization & Tools',
      items: [
        { id: 'sql', label: 'SQL Optimizer', icon: Terminal },
        { id: 'chat', label: 'AI Database Copilot', icon: MessageSquare },
        {
          id: 'recommendations',
          label: 'Approval Center',
          icon: ShieldCheck,
          badge: pendingRecs > 0 ? String(pendingRecs) : undefined,
          badgeColor: 'bg-amber-100 text-amber-800'
        },
        { id: 'reports', label: 'Reports & History', icon: FileText },
        { id: 'settings', label: 'Settings', icon: Settings }
      ]
    }
  ];

  return (
    <aside className="w-60 bg-white border-r border-slate-200 flex flex-col justify-between p-3 shrink-0 select-none overflow-hidden">
      <div className="space-y-5 overflow-y-auto pr-1 min-h-0">
        {navSections.map(sec => (
          <div key={sec.group}>
            <div className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {sec.group}
            </div>
            <div className="space-y-0.5">
              {sec.items.map(item => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    id={`nav-${item.id}`}
                    onClick={() => onTabChange(item.id)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive
                        ? 'bg-slate-900 text-white font-medium shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                      <span className="truncate">{item.label}</span>
                    </div>
                    {item.badge && (
                      <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${item.badgeColor}`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="pt-3 border-t border-slate-200 px-2 text-[11px] text-slate-500 flex items-center justify-between">
        <span>Corporate Edition</span>
        <span className="font-mono text-[10px] text-slate-500">v2.2</span>
      </div>
    </aside>
  );
};

export default SidebarNav;
