import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ProjectProvider, useProject } from './context/ProjectContext.jsx';
import { Navbar } from './components/Navbar.jsx';
import { SidebarNav } from './components/SidebarNav.jsx';
import { AuthPage } from './pages/AuthPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { ConnectionPage } from './pages/ConnectionPage.jsx';
import { ReviewPage } from './pages/ReviewPage.jsx';
import { HealthScorePage } from './pages/HealthScorePage.jsx';
import { FindingsPage } from './pages/FindingsPage.jsx';
import { ERDiagramPage } from './pages/ERDiagramPage.jsx';
import { DataQualityPage } from './pages/DataQualityPage.jsx';
import { SqlAnalyzerPage } from './pages/SqlAnalyzerPage.jsx';
import { ChatbotPage } from './pages/ChatbotPage.jsx';
import { RecommendationsPage } from './pages/RecommendationsPage.jsx';
import { ReportsPage } from './pages/ReportsPage.jsx';
import { HistoryComparePage } from './pages/HistoryComparePage.jsx';
import { ProjectsPage } from './pages/ProjectsPage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
import { MigrationPage } from './pages/MigrationPage.jsx';
import BeforeAfterPage from './pages/BeforeAfterPage.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { api } from './api.js';

const MainAppLayout = () => {
  const { user, loading: authLoading } = useAuth();
  const { activeProject, refreshReviewData, refreshSchema } = useProject();

  const [currentTab, setCurrentTab] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [reviewing, setReviewing] = useState(false);
  const [reviewBanner, setReviewBanner] = useState(null);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-600 font-mono text-xs">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-slate-700 animate-ping"></span>
          <span>Initializing AI Database Reviewer Workspace...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  const handleTriggerReview = async () => {
    if (!activeProject || reviewing) return;
    setReviewing(true);
    setReviewBanner(null);
    try {
      const res = await api.triggerReview(activeProject.id);
      await refreshReviewData();
      await refreshSchema();
      setReviewBanner({
        type: 'success',
        message: `Review completed! Generated health score: ${res.review.healthScore.overall}/100 (${res.review.findings.length} findings).`
      });
      setTimeout(() => setReviewBanner(null), 6000);
    } catch (err) {
      setReviewBanner({
        type: 'error',
        message: err.message || 'Review execution failed.'
      });
    } finally {
      setReviewing(false);
    }
  };

  return (
    <div className="h-screen bg-slate-50 text-slate-900 flex flex-col antialiased">
      {/* Top Navigation Bar */}
      <Navbar
        onOpenNewProjectModal={() => setCurrentTab('projects')}
        onNavigateToTab={tab => setCurrentTab(tab)}
      />

      {/* Review Feedback Toast / Banner */}
      {reviewBanner && (
        <div
          className={`px-4 py-2.5 text-xs flex items-center justify-between z-30 transition-all ${
            reviewBanner.type === 'success'
              ? 'bg-emerald-500/20 border-b border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/20 border-b border-rose-500/30 text-rose-300'
          }`}
        >
          <span className="font-medium">{reviewBanner.message}</span>
          <button
            onClick={() => setReviewBanner(null)}
            className="text-[11px] underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content Area with Sidebar */}
      <div className="flex-1 flex overflow-hidden min-h-0">
        {/* Collapsible Sidebar */}
        <SidebarNav
          activeTab={currentTab}
          onTabChange={tab => setCurrentTab(tab)}
        />

        {/* Tab Content Router */}
        <main className="flex-1 overflow-y-auto bg-slate-50 text-slate-900">
          <ErrorBoundary resetKey={currentTab}>
          {currentTab === 'dashboard' && (
            <DashboardPage
              onNavigateToTab={setCurrentTab}
              onTriggerReview={handleTriggerReview}
              reviewing={reviewing}
            />
          )}

          {currentTab === 'projects' && (
            <ProjectsPage onNavigateToTab={setCurrentTab} />
          )}

          {currentTab === 'connection' && (
            <ConnectionPage onNavigateToTab={setCurrentTab} />
          )}

          {currentTab === 'migration' && <MigrationPage onNavigateToTab={setCurrentTab} />}

          {currentTab === 'review' && (
            <ReviewPage
              onNavigateToTab={setCurrentTab}
              onTriggerReview={handleTriggerReview}
              reviewing={reviewing}
            />
          )}

          {currentTab === 'health' && (
            <HealthScorePage onNavigateToTab={setCurrentTab} />
          )}

          {currentTab === 'findings' && <FindingsPage onNavigateToTab={setCurrentTab} />}

          {currentTab === 'erdiagram' && <ERDiagramPage />}

          {(currentTab === 'data-quality' || currentTab === 'quality') && <DataQualityPage />}

          {(currentTab === 'sql-analyzer' || currentTab === 'sql') && <SqlAnalyzerPage />}

          {currentTab === 'chat' && <ChatbotPage />}

          {currentTab === 'recommendations' && <RecommendationsPage onNavigateToTab={setCurrentTab} />}

          {currentTab === 'history' && <HistoryComparePage />}

          {currentTab === 'reports' && <ReportsPage />}

          {currentTab === 'beforeafter' && <BeforeAfterPage onNavigateToTab={setCurrentTab} />}
          {currentTab === 'settings' && <SettingsPage />}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <ProjectProvider>
        <MainAppLayout />
      </ProjectProvider>
    </AuthProvider>
  );
}
