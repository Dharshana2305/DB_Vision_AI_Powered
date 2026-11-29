const API_BASE = '/api';

export function getAuthToken() {
  return localStorage.getItem('ai_db_reviewer_token');
}

export function setAuthToken(token) {
  if (token) {
    localStorage.setItem('ai_db_reviewer_token', token);
  } else {
    localStorage.removeItem('ai_db_reviewer_token');
  }
}

const NETWORK_HINT =
  'Cannot reach the DB Vision server. Make sure it is running (npm run dev) and refresh the page.';

async function safeFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch {
    throw new Error(NETWORK_HINT);
  }
}

async function readError(res, fallback) {
  let errorMsg = fallback || `Error ${res.status}: ${res.statusText}`;
  try {
    const data = await res.clone().json();
    if (data?.error) {
      errorMsg = typeof data.error === 'string' ? data.error : (data.error.message || errorMsg);
    } else if (data?.message) {
      errorMsg = data.message;
    }
  } catch {
    // body was not JSON
  }
  return errorMsg;
}

async function request(endpoint, options = {}) {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await safeFetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers
  });

  if (!res.ok) {
    throw new Error(await readError(res));
  }

  try {
    return await res.json();
  } catch {
    return { success: true };
  }
}

/** Authenticated file download (an <a href> cannot send the Bearer token). */
async function downloadAuthenticated(endpoint, fallbackName) {
  const token = getAuthToken();
  const res = await safeFetch(`${API_BASE}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  if (!res.ok) {
    throw new Error(await readError(res, `Download failed with status ${res.status}`));
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition');
  let filename = fallbackName;
  const match = disposition && disposition.match(/filename="?([^";]+)"?/i);
  if (match) filename = match[1];

  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'download';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

export const api = {
  // Auth & OTP
  register: (name, email, password, registrationToken) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, registrationToken })
    }),

  sendOtp: (email, name) =>
    request('/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ email, ...(name ? { name, purpose: 'register' } : {}) })
    }),

  verifyOtp: (email, otp) =>
    request('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp })
    }),

  login: (email, password) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    }),

  guestLogin: () =>
    request('/auth/guest', {
      method: 'POST'
    }),

  getMe: () => request('/auth/me'),

  // Workspaces (Projects)
  getProjects: () => request('/projects'),
  getProject: (id) => request(`/projects/${id}`),
  createProject: (data) =>
    request('/projects', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  deleteProject: (id) =>
    request(`/projects/${id}`, { method: 'DELETE' }),

  // Database Connection
  getSamples: () => request('/samples'),

  loadSample: (projectId, sampleId) =>
    request(`/projects/${projectId}/load-sample`, {
      method: 'POST',
      body: JSON.stringify({ sampleId })
    }),

  connectDatabase: (projectId, config) =>
    request(`/projects/${projectId}/connection`, {
      method: 'POST',
      body: JSON.stringify(config)
    }),

  disconnectDatabase: (projectId) =>
    request(`/projects/${projectId}/disconnect`, {
      method: 'POST'
    }),

  uploadDatabaseFile: async (projectId, file, onProgress) => {
    const CHUNK_SIZE = 8 * 1024 * 1024;
    const totalSize = file.size;
    const totalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE));
    const uploadId = `UP-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

    let lastResult = null;

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      const start = chunkIndex * CHUNK_SIZE;
      const end = Math.min(totalSize, start + CHUNK_SIZE);
      const chunkBlob = file.slice(start, end);

      const formData = new FormData();
      formData.append('chunk', chunkBlob, file.name);
      formData.append('uploadId', uploadId);
      formData.append('chunkIndex', String(chunkIndex));
      formData.append('totalChunks', String(totalChunks));
      formData.append('filename', file.name);
      formData.append('totalSize', String(totalSize));

      const res = await request(`/projects/${projectId}/upload-chunk`, {
        method: 'POST',
        body: formData
      });

      lastResult = res;

      const currentBytes = Math.min(totalSize, (chunkIndex + 1) * CHUNK_SIZE);
      const percent = Math.min(100, Math.round(((chunkIndex + 1) / totalChunks) * 100));

      if (onProgress) {
        onProgress({
          percent,
          currentMb: parseFloat((currentBytes / (1024 * 1024)).toFixed(1)),
          totalMb: parseFloat((totalSize / (1024 * 1024)).toFixed(1)),
          chunkIndex: chunkIndex + 1,
          totalChunks
        });
      }
    }

    return lastResult || { success: true, message: 'Upload completed' };
  },

  getSchema: (projectId) => request(`/projects/${projectId}/schema`),

  // Review & Compare
  runReview: (projectId) =>
    request(`/projects/${projectId}/review/run`, {
      method: 'POST'
    }),

  getReviews: (projectId) => request(`/projects/${projectId}/reviews`),
  getReview: (projectId, reviewId) => request(`/projects/${projectId}/reviews/${reviewId}`),
  compareReviews: (projectId, r1, r2) =>
    request(`/projects/${projectId}/compare?r1=${r1 || ''}&r2=${r2 || ''}`),

  // Findings
  getFindings: (projectId) => request(`/projects/${projectId}/findings`),

  updateFinding: (findingId, updates, projectId) =>
    request(`/findings/${encodeURIComponent(findingId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...updates, ...(projectId ? { projectId } : {}) })
    }),

  applyFindingFix: (findingId, projectId) =>
    request(`/findings/${encodeURIComponent(findingId)}/apply-fix`, {
      method: 'POST',
      body: JSON.stringify({ projectId })
    }),

  rollbackFindingFix: (findingId, projectId) =>
    request(`/findings/${encodeURIComponent(findingId)}/rollback-fix`, {
      method: 'POST',
      body: JSON.stringify({ projectId })
    }),

  // Data Quality Profiler
  profileTable: (projectId, tableName, maxRows = 500) =>
    request(`/projects/${projectId}/profile`, {
      method: 'POST',
      body: JSON.stringify({ tableName, maxRows })
    }),

  // Recommendations & Approvals
  getRecommendations: (projectId) =>
    request(`/projects/${projectId}/recommendations`),

  approveRecommendation: (recId, projectId) =>
    request(`/recommendations/${encodeURIComponent(recId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ projectId })
    }),

  batchApproveRecommendations: (projectId, recommendationIds) =>
    request(`/projects/${projectId}/recommendations/batch-approve`, {
      method: 'POST',
      body: JSON.stringify({ recommendationIds })
    }),

  approveAllRecommendations: (projectId) =>
    request(`/projects/${projectId}/recommendations/approve-all`, {
      method: 'POST'
    }),

  fixAllFindingsAndFlaws: (projectId) =>
    request(`/projects/${projectId}/fix-all`, {
      method: 'POST'
    }),

  resetAudit: (projectId) =>
    request(`/projects/${projectId}/reset-audit`, {
      method: 'POST'
    }),

  downloadUpdatedDatabaseFile: (projectId, format = 'sqlite', customFilename) =>
    downloadAuthenticated(
      `/projects/${projectId}/export?format=${encodeURIComponent(format)}`,
      customFilename || `hardened_database.${format}`
    ),

  // Reports
  exportReport: (projectId, format) => {
    const map = {
      json: { path: 'report/export/json', name: 'database-audit-report.json' },
      csv: { path: 'report/export/csv', name: 'database-findings.csv' },
      sql: { path: 'report/export/sql', name: 'remediation-script.sql' }
    };
    const target = map[format];
    if (!target) return Promise.reject(new Error(`Unsupported export format: ${format}`));
    return downloadAuthenticated(`/projects/${projectId}/${target.path}`, target.name);
  },

  downloadDatabaseFile: (projectId) =>
    downloadAuthenticated(`/projects/${projectId}/download-db`, 'updated-database.db'),

  // Database conversion (MySQL / PostgreSQL / SQLite / MongoDB)
  getMigrationOptions: projectId => request(`/projects/${projectId}/migration/options`),
  previewMigration: (projectId, targetType) =>
    request(`/projects/${projectId}/migration/preview`, { method: 'POST', body: JSON.stringify({ targetType }) }),
  startMigration: (projectId, payload) =>
    request(`/projects/${projectId}/migration/start`, { method: 'POST', body: JSON.stringify(payload) }),
  getMigrationJob: (projectId, jobId) => request(`/projects/${projectId}/migration/jobs/${jobId}`),
  downloadMigrationFile: (projectId, jobId, filename) =>
    downloadAuthenticated(`/projects/${projectId}/migration/jobs/${jobId}/download`, filename),

  downloadMigrationScript: (projectId) =>
    downloadAuthenticated(`/projects/${projectId}/download-migration`, 'database-remediation.sql'),

  rejectRecommendation: (recId, projectId, reason) =>
    request(`/recommendations/${encodeURIComponent(recId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ projectId, reason })
    }),

  acknowledgeRecommendation: (recId, projectId, note) =>
    request(`/recommendations/${encodeURIComponent(recId)}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ projectId, note })
    }),

  rollbackRecommendation: (recId, projectId) =>
    request(`/recommendations/${encodeURIComponent(recId)}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ projectId })
    }),

  // Audit Logs
  getAuditLogs: (projectId, databaseKey) =>
    request(`/projects/${projectId}/audit-logs${databaseKey ? `?databaseKey=${encodeURIComponent(databaseKey)}` : ''}`),

  // SQL Analyzer
  analyzeSql: (projectId, sql) =>
    request(`/projects/${projectId}/sql/analyze`, {
      method: 'POST',
      body: JSON.stringify({ sql })
    }),

  executeSql: (projectId, sql, maxRows = 100) =>
    request(`/projects/${projectId}/sql/execute`, {
      method: 'POST',
      body: JSON.stringify({ sql, maxRows })
    }),

  benchmarkSql: (projectId, sql, optimizedSql) =>
    request(`/projects/${projectId}/sql/benchmark`, {
      method: 'POST',
      body: JSON.stringify({ sql, optimizedSql })
    }),

  // Chat & Explain
  getChatHistory: (projectId, databaseKey) =>
    request(`/projects/${projectId}/chat${databaseKey ? `?databaseKey=${encodeURIComponent(databaseKey)}` : ''}`),

  /** Streams the Copilot answer; onToken(text) is called as it is written. Resolves with the final payload. */
  sendChatMessageStream: async (projectId, message, databaseKey, onToken) => {
    const token = getAuthToken();
    const res = await safeFetch(`${API_BASE}/projects/${projectId}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ message, databaseKey })
    });
    if (!res.ok) throw new Error(await readError(res));

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let final = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 2);
        if (!block.startsWith('data:')) continue;
        let evt;
        try { evt = JSON.parse(block.slice(5).trim()); } catch { continue; }
        if (evt.type === 'token') onToken?.(evt.text);
        else if (evt.type === 'done') final = evt;
        else if (evt.type === 'error') throw new Error(evt.message);
      }
    }
    if (!final) throw new Error('The answer was interrupted. Please try again.');
    return final;
  },

  sendChatMessage: (projectId, message, databaseKey) =>
    request(`/projects/${projectId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message, databaseKey })
    }),

  clearChatHistory: (projectId, databaseKey) =>
    request(
      `/projects/${projectId}/chat${databaseKey ? `?databaseKey=${encodeURIComponent(databaseKey)}` : ''}`,
      { method: 'DELETE' }
    ),

  explainDatabase: (projectId) =>
    request(`/projects/${projectId}/explain`, {
      method: 'POST'
    }),

  createFixCopy: (projectId, { scope = 'all', ids = [] } = {}) =>
    request(`/projects/${projectId}/fix-copy`, { method: 'POST', body: JSON.stringify({ scope, ids }) }),

  createMongoIndex: (projectId, operation) =>
    request(`/projects/${projectId}/mongo/create-index`, { method: 'POST', body: JSON.stringify({ operation }) }),

  getBeforeAfter: (projectId, from, to) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const qs = q.toString();
    return request(`/projects/${projectId}/before-after${qs ? `?${qs}` : ''}`);
  },
  resetBaseline: (projectId) => request(`/projects/${projectId}/baseline/reset`, { method: 'POST' }),

  triggerReview: (projectId) =>
    request(`/projects/${projectId}/review/run`, {
      method: 'POST'
    }),

  // Settings
  getSettings: () => request('/settings'),
  updateSettings: (updates) =>
    request('/settings', {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
  testOllama: (baseUrl) =>
    request('/settings/test-ollama', {
      method: 'POST',
      body: JSON.stringify({ baseUrl })
    }),
  getSystemInfo: () => request('/settings/system-info'),
  getDiagnostics: () => request('/settings/system-info')
};

export default api;
