import fs from 'fs';
import path from 'path';
import { SQLiteAdapter } from './SQLiteAdapter.js';
import { MySQLAdapter, PostgreSQLAdapter, MariaDBAdapter } from './SQLAdapters.js';
import { MongoDBAdapter } from './NoSQLAdapters.js';
import { SAMPLE_DATABASES } from './SampleDatabases.js';

// Cache active project database connections in memory
const activeAdapters = new Map();

export class AdapterFactory {
  static getActiveAdapter(projectId) {
    return activeAdapters.get(projectId);
  }

  /** Path of the persisted, remediated working copy for sample databases. */
  static workingCopyPath(projectId, config) {
    const safeId = String(config?.sampleId || 'sample').replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(process.cwd(), 'data', 'databases', `${projectId}-${safeId}.working.sqlite`);
  }

  /**
   * Discard remediated working copies so the next connection starts from the pristine source.
   * Used when a database is (re)loaded or the audit is reset.
   */
  static discardWorkingCopy(projectId, config) {
    const targets = [];
    if (config?.isSample && config?.sampleId) targets.push(AdapterFactory.workingCopyPath(projectId, config));
    if (config?.filePath && /\.sql$/i.test(config.filePath)) {
      targets.push(config.filePath.replace(/\.sql$/i, '.working.sqlite'));
    }
    for (const t of targets) {
      try {
        if (fs.existsSync(t)) fs.unlinkSync(t);
      } catch (e) {
        console.warn('Could not remove working copy:', e.message);
      }
    }
  }

  static removeAdapter(projectId) {
    const existing = activeAdapters.get(projectId);
    if (existing) {
      existing.disconnect().catch(err => console.warn('Error disconnecting adapter:', err));
      activeAdapters.delete(projectId);
    }
  }

  /**
   * Stored file paths can point to another machine (e.g. a project folder that was moved or zipped).
   * Fall back to the local data/uploads folder using the original file name.
   */
  static resolveLocalPath(filePath) {
    if (!filePath || fs.existsSync(filePath)) return filePath;
    const base = path.basename(String(filePath).replace(/\\/g, '/'));
    for (const dir of ['uploads', 'databases']) {
      const candidate = path.join(process.cwd(), 'data', dir, base);
      if (fs.existsSync(candidate)) return candidate;
    }
    return filePath;
  }

  static async createAdapter(
    projectId,
    inputConfig,
    fileBuffer
  ) {
    this.removeAdapter(projectId);

    const config = { ...inputConfig };
    if (config.filePath) config.filePath = AdapterFactory.resolveLocalPath(config.filePath);

    let adapter;

    if (config.filePath && fs.existsSync(config.filePath)) {
      adapter = new SQLiteAdapter({
        filePath: config.filePath,
        databaseName: config.name || 'sqlite_db'
      });
    } else if (config.isSample && config.sampleId) {
      const sample = SAMPLE_DATABASES.find(s => s.id === config.sampleId) || SAMPLE_DATABASES[0];
      adapter = new SQLiteAdapter({
        rawSql: sample.schemaSql,
        persistPath: AdapterFactory.workingCopyPath(projectId, config),
        databaseName: sample.name
      });
    } else if (fileBuffer) {
      const filenameLower = (config.name || '').toLowerCase();
      const isSqlByExt = filenameLower.endsWith('.sql');
      const head = fileBuffer.slice(0, 1024).toString('utf-8');
      const isSqlByContent = /create\s+table/i.test(head) ||
                            head.trim().startsWith('--') ||
                            head.trim().startsWith('/*') ||
                            head.includes(';') ||
                            /insert\s+into/i.test(head);
      const isSqlText = isSqlByExt || isSqlByContent;
      if (isSqlText) {
        adapter = new SQLiteAdapter({
          rawSql: fileBuffer.toString('utf-8'),
          databaseName: config.name || 'imported_sql'
        });
      } else {
        adapter = new SQLiteAdapter({
          fileBuffer,
          databaseName: config.name || 'uploaded_sqlite'
        });
      }
    } else if (config.sqlContent) {
      adapter = new SQLiteAdapter({
        rawSql: config.sqlContent,
        databaseName: config.name || 'custom_sql'
      });
    } else {
      switch (config.type) {
        case 'sqlite':
          adapter = new SQLiteAdapter({
            filePath: config.filePath,
            databaseName: config.databaseName || 'sqlite_db'
          });
          break;
        case 'mysql':
          adapter = new MySQLAdapter(config);
          break;
        case 'postgres':
        case 'postgresql':
          adapter = new PostgreSQLAdapter(config);
          break;
        case 'mariadb':
          adapter = new MariaDBAdapter(config);
          break;
        case 'mongodb':
          adapter = new MongoDBAdapter(config);
          break;
        default:
          throw new Error(`Unsupported database engine: ${config.type}`);
      }
    }

    const connected = await adapter.connect();
    if (connected === false) {
      throw new Error('Unable to open the database. The file may be corrupted or contain invalid SQL.');
    }
    activeAdapters.set(projectId, adapter);
    return adapter;
  }
}
