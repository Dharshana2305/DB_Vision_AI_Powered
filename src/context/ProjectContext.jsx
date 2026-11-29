import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../api.js';
import { useAuth } from './AuthContext.jsx';

const ProjectContext = createContext(null);

export const ProjectProvider = ({ children }) => {
  const { user } = useAuth();
  const [projects, setProjects] = useState([]);
  const [activeProject, setActiveProject] = useState(null);
  const [schema, setSchema] = useState(null);
  const [latestReview, setLatestReview] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [fixSummary, setFixSummary] = useState(null);

  const refreshProjects = useCallback(async () => {
    if (!user) {
      setProjects([]);
      setActiveProject(null);
      setSchema(null);
      setLatestReview(null);
      setRecommendations([]);
      return;
    }
    setLoadingProjects(true);
    try {
      const res = await api.getProjects();
      const list = res.projects || [];
      setProjects(list);

      const savedProjectId = localStorage.getItem('ai_db_reviewer_active_proj');
      const found = list.find(p => p.id === savedProjectId);

      if (found) {
        setActiveProject(prev => (prev && JSON.stringify(prev) === JSON.stringify(found) ? prev : found));
      } else if (list.length > 0) {
        setActiveProject(list[0]);
        localStorage.setItem('ai_db_reviewer_active_proj', list[0].id);
      } else {
        setActiveProject(null);
      }
    } catch (err) {
      console.error('Failed to load projects:', err);
    } finally {
      setLoadingProjects(false);
    }
  }, [user]);

  const refreshSchema = useCallback(async () => {
    if (!activeProject?.id) {
      setSchema(null);
      return;
    }
    try {
      const res = await api.getSchema(activeProject.id);
      setSchema(res.schema);
    } catch {
      setSchema(null);
    }
  }, [activeProject?.id]);

  const refreshReviewData = useCallback(async () => {
    if (!activeProject?.id) {
      setLatestReview(null);
      setRecommendations([]);
      return;
    }
    try {
      const revRes = await api.getReviews(activeProject.id);
      if (revRes.reviews && revRes.reviews.length > 0) {
        setLatestReview(revRes.reviews[0]);
      } else {
        setLatestReview(null);
      }

      const recRes = await api.getRecommendations(activeProject.id);
      setRecommendations(recRes.recommendations || []);

      const prjRes = await api.getProjects();
      if (prjRes.projects) {
        setProjects(prjRes.projects);
        const updatedCurr = prjRes.projects.find(p => p.id === activeProject.id);
        if (updatedCurr) {
          // Keep the same object when nothing changed so pages do not refetch needlessly
          setActiveProject(prev =>
            prev && JSON.stringify(prev) === JSON.stringify(updatedCurr) ? prev : updatedCurr
          );
        }
      }
    } catch (err) {
      console.error('Failed to refresh review data:', err);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    refreshProjects();
  }, [refreshProjects]);

  useEffect(() => {
    if (activeProject?.id) {
      refreshSchema();
      refreshReviewData();
    } else {
      setSchema(null);
      setLatestReview(null);
      setRecommendations([]);
    }
  }, [activeProject?.id, refreshSchema, refreshReviewData]);

  const selectProject = (p) => {
    setActiveProject(p);
    if (p?.id) {
      localStorage.setItem('ai_db_reviewer_active_proj', p.id);
    }
  };

  const switchProject = (id) => {
    const found = projects.find(p => p.id === id);
    if (found) selectProject(found);
  };

  const createProject = async (data) => {
    const res = await api.createProject(data);
    await refreshProjects();
    selectProject(res.project);
    return res.project;
  };

  /** Makes a project the active workspace using a fresh server list (avoids stale state). */
  const openProject = async (id) => {
    localStorage.setItem('ai_db_reviewer_active_proj', id);
    const res = await api.getProjects();
    const list = res.projects || [];
    setProjects(list);
    const found = list.find(p => p.id === id);
    if (found) setActiveProject(found);
    return found;
  };

  /**
   * Fixes never touch the original database. Copies it (e.g. "check" -> "check(1)"), applies the
   * fixes to the copy and opens the copy as the active workspace. Returns null if cancelled.
   */
  const fixInCopy = async ({ scope = 'all', ids = [] } = {}) => {
    if (!activeProject) return null;
    const base = activeProject.name.replace(/\(\d+\)\s*$/, '').trim();
    const taken = new Set(projects.map(p => p.name));
    let n = 1;
    while (taken.has(`${base}(${n})`)) n++;
    const copyName = `${base}(${n})`;

    const ok = window.confirm(
      `Your original database "${activeProject.name}" will NOT be changed.\n\n` +
      `DB Vision will copy everything (all tables/collections and data) into a new connection named "${copyName}", ` +
      `apply the fixes there and open it.\n\nThis can take a little while for large databases. Continue?`
    );
    if (!ok) return null;

    const res = await api.createFixCopy(activeProject.id, { scope, ids });
    await openProject(res.project.id);
    setFixSummary({ ...res, originalName: activeProject.name, createdAt: new Date().toISOString() });
    return res;
  };

  const deleteProject = async (id) => {
    await api.deleteProject(id);
    if (localStorage.getItem('ai_db_reviewer_active_proj') === id) {
      localStorage.removeItem('ai_db_reviewer_active_proj');
    }
    await refreshProjects();
  };

  return (
    <ProjectContext.Provider
      value={{
        projects,
        activeProject,
        schema,
        latestReview,
        recommendations,
        loadingProjects,
        refreshProjects,
        selectProject,
        switchProject,
        openProject,
        fixInCopy,
        fixSummary,
        setFixSummary,
        createProject,
        deleteProject,
        refreshSchema,
        refreshReviewData
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
};

export const useProject = () => {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProject must be used within ProjectProvider');
  return ctx;
};

export default ProjectContext;
