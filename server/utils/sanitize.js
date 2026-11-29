/** Never send secrets or bulky snapshot history to the browser. */
export function sanitizeProject(p) {
  if (!p) return p;
  const { baseline: _b, snapshots, connectionConfig, ...rest } = p;
  const safe = { ...rest, snapshotCount: snapshots?.length || 0 };
  if (connectionConfig) {
    const { password: _pw, connectionString, ...cfg } = connectionConfig;
    safe.connectionConfig = {
      ...cfg,
      hasPassword: Boolean(_pw),
      ...(connectionString ? { connectionString: String(connectionString).replace(/\/\/([^:@/]+):([^@]+)@/, '//$1:****@') } : {})
    };
  }
  return safe;
}
