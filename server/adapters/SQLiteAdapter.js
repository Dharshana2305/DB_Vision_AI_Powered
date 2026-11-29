import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';
import { BaseDatabaseAdapter } from './DatabaseAdapter.js';
import { splitSqlStatements } from '../utils/fixUtils.js';

let SQLModule = null;

export class SQLiteAdapter extends BaseDatabaseAdapter {
  constructor(options = {}) {
    super('sqlite');
    this.db = null;
    this.dbBuffer = options.fileBuffer || null;
    this.filePath = options.filePath;
    this.rawSqlInit = options.rawSql;
    // Where modified state is persisted. For .sql sources (or in-memory samples) we never
    // overwrite the original text file with binary data; a separate working copy is used.
    this.persistPath = options.persistPath || null;
    if (!this.persistPath && this.filePath && /\.sql$/i.test(this.filePath)) {
      this.persistPath = this.filePath.replace(/\.sql$/i, '.working.sqlite');
    }
    this.databaseName = options.databaseName || 'main';
  }

  getCapabilities() {
    return {
      supportsSQL: true,
      supportsNoSQL: false,
      supportsForeignKeys: true,
      supportsIndexes: true,
      supportsExplainPlan: true,
      supportsSafeModifications: true,
      supportsTransactions: true,
      supportsBenchmark: true,
      supportsDataProfiling: true,
      supportsDirectRollback: true,
      supportedConnectionTypes: ['fileUpload', 'sampleDatabase', 'connectionString']
    };
  }

  async getSqlModule() {
    if (!SQLModule) {
      SQLModule = await initSqlJs();
    }
    return SQLModule;
  }

  async connect() {
    try {
      const SQL = await this.getSqlModule();

      let restoredFromWorkingCopy = false;
      if (this.persistPath && fs.existsSync(this.persistPath)) {
        try {
          this.db = new SQL.Database(new Uint8Array(fs.readFileSync(this.persistPath)));
          restoredFromWorkingCopy = true;
        } catch (e) {
          console.warn('Working copy unreadable, rebuilding from source:', e.message);
          this.db = null;
        }
      }

      if (restoredFromWorkingCopy) {
        // state restored from previously remediated working copy
      } else if (this.dbBuffer) {
        this.db = new SQL.Database(new Uint8Array(this.dbBuffer));
      } else if (this.filePath && fs.existsSync(this.filePath)) {
        const fileData = fs.readFileSync(this.filePath);
        const looksBinary = fileData.slice(0, 15).toString('latin1') === 'SQLite format 3';
        if (this.filePath.toLowerCase().endsWith('.sql') && !looksBinary) {
          this.db = new SQL.Database();
          this.db.exec(fileData.toString('utf-8'));
        } else {
          // Real SQLite binary (including legacy .sql files that were overwritten with binary data)
          this.db = new SQL.Database(new Uint8Array(fileData));
        }
      } else {
        this.db = new SQL.Database();
      }

      if (this.rawSqlInit && !restoredFromWorkingCopy) {
        this.db.exec(this.rawSqlInit);
      }

      try {
        this.db.exec('PRAGMA synchronous = OFF; PRAGMA journal_mode = MEMORY; PRAGMA cache_size = -64000;');
      } catch {}

      this.db.exec('PRAGMA foreign_keys = ON;');
      return true;
    } catch (err) {
      console.error('Failed to initialize SQLite connection:', err);
      return false;
    }
  }

  async disconnect() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  /** Persist current in-memory database to disk (never overwrites .sql sources). */
  persist() {
    const target = this.persistPath || (this.filePath && !/\.sql$/i.test(this.filePath) ? this.filePath : null);
    if (!target || !this.db) return;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(this.db.export()));
    } catch (writeErr) {
      console.warn('Failed to write SQLite updates to disk:', writeErr.message);
    }
  }

  exportBinaryDatabase() {
    if (!this.db) throw new Error('Database not connected');
    const u8 = this.db.export();
    return Buffer.from(u8);
  }

  /** Writes a full copy of the in-memory database to a new .sqlite file and returns its path. */
  async cloneDatabase(_newName, targetPath) {
    if (!this.db) await this.connect();
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, Buffer.from(this.db.export()));
    return { filePath: targetPath, warnings: [] };
  }

  /** Names of views that currently exist (used to detect already-applied remediations). */
  async listViews() {
    if (!this.db) return [];
    try {
      const res = this.db.exec("SELECT name FROM sqlite_master WHERE type='view';");
      return (res[0]?.values || []).map(v => String(v[0]));
    } catch {
      return [];
    }
  }

  exportSqlDump() {
    if (!this.db) throw new Error('Database not connected');
    const tablesRes = this.db.exec("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC;");
    const indicesRes = this.db.exec("SELECT name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%';");

    let dump = `-- ========================================================\n`;
    dump += `-- Hardened & Remediated Database Schema Export\n`;
    dump += `-- Database Name: ${this.databaseName}\n`;
    dump += `-- Exported At: ${new Date().toISOString()}\n`;
    dump += `-- Generated by DB Vision AI\n`;
    dump += `-- ========================================================\n\n`;
    dump += `PRAGMA foreign_keys = ON;\n`;
    dump += `BEGIN TRANSACTION;\n\n`;

    const tables = tablesRes[0]?.values || [];
    for (const [name, sql] of tables) {
      if (!name || !sql) continue;
      dump += `-- --------------------------------------------------------\n`;
      dump += `-- Table structure for "${name}"\n`;
      dump += `-- --------------------------------------------------------\n`;
      dump += `${sql};\n\n`;

      try {
        const rowsRes = this.db.exec(`SELECT * FROM "${name}";`);
        if (rowsRes.length > 0 && rowsRes[0].values.length > 0) {
          const cols = rowsRes[0].columns.map(c => `"${c}"`).join(', ');
          dump += `-- Data for table "${name}" (${rowsRes[0].values.length} records)\n`;
          for (const row of rowsRes[0].values) {
            const vals = row.map(v => {
              if (v === null || v === undefined) return 'NULL';
              if (typeof v === 'number') return v;
              return `'${String(v).replace(/'/g, "''")}'`;
            }).join(', ');
            dump += `INSERT INTO "${name}" (${cols}) VALUES (${vals});\n`;
          }
          dump += '\n';
        }
      } catch (err) {
        console.warn(`Export data rows failed for table ${name}:`, err);
      }
    }

    const indices = indicesRes[0]?.values || [];
    if (indices.length > 0) {
      dump += `-- --------------------------------------------------------\n`;
      dump += `-- Secondary Performance Indexes & Constraints\n`;
      dump += `-- --------------------------------------------------------\n`;
      for (const [_name, sql] of indices) {
        if (sql) dump += `${sql};\n`;
      }
      dump += '\n';
    }

    dump += `COMMIT;\n`;
    return dump;
  }

  async testConnection() {
    const start = performance.now();
    try {
      if (!this.db) {
        await this.connect();
      }
      if (!this.db) {
        return { success: false, message: 'Database could not be initialized.' };
      }
      const res = this.db.exec('SELECT sqlite_version() as version;');
      const version = res[0]?.values[0]?.[0] || '3.x';
      const latency = Math.round(performance.now() - start);

      const tableRes = this.db.exec("SELECT count(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
      const tableCount = Number(tableRes[0]?.values[0]?.[0] || 0);

      return {
        success: true,
        message: `Successfully connected to SQLite (${tableCount} tables loaded)`,
        latencyMs: latency,
        serverVersion: `SQLite v${version}`
      };
    } catch (err) {
      return {
        success: false,
        message: err?.message || 'Failed to connect to database',
        latencyMs: Math.round(performance.now() - start)
      };
    }
  }

  async extractSchema() {
    if (!this.db) await this.connect();
    if (!this.db) throw new Error('Database not connected');

    const tablesQuery = `
      SELECT name, sql 
      FROM sqlite_master 
      WHERE type='table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name ASC;
    `;
    const tablesRes = this.db.exec(tablesQuery);
    const rawTables = tablesRes[0]?.values || [];

    const tables = [];
    let totalCols = 0;
    let totalIdx = 0;
    let totalFks = 0;
    let totalRows = 0;

    for (const [tName] of rawTables) {
      const tableName = String(tName);

      const colInfoRes = this.db.exec(`PRAGMA table_info("${tableName}");`);
      const colValues = colInfoRes[0]?.values || [];

      const fkRes = this.db.exec(`PRAGMA foreign_key_list("${tableName}");`);
      const fkValues = fkRes[0]?.values || [];

      const idxRes = this.db.exec(`PRAGMA index_list("${tableName}");`);
      const idxValues = idxRes[0]?.values || [];

      let rowCount = 0;
      try {
        const countRes = this.db.exec(`SELECT COUNT(*) FROM "${tableName}";`);
        rowCount = Number(countRes[0]?.values[0]?.[0] || 0);
      } catch {
        rowCount = 0;
      }
      totalRows += rowCount;

      let sampleRows = [];
      try {
        const sampleRes = this.db.exec(`SELECT * FROM "${tableName}" LIMIT 10;`);
        if (sampleRes[0]) {
          const cols = sampleRes[0].columns;
          sampleRows = sampleRes[0].values.map(vals => {
            const row = {};
            cols.forEach((col, i) => {
              row[col] = vals[i];
            });
            return row;
          });
        }
      } catch {
        sampleRows = [];
      }

      const foreignKeys = fkValues.map(fk => ({
        columnName: String(fk[3]),
        referencedTable: String(fk[2]),
        referencedColumn: String(fk[4] || 'id'),
        onUpdate: String(fk[5] || 'NO ACTION'),
        onDelete: String(fk[6] || 'NO ACTION'),
        inferred: false,
        confidence: 100
      }));
      totalFks += foreignKeys.length;

      const indexes = [];
      for (const idx of idxValues) {
        const idxName = String(idx[1]);
        const isUnique = Number(idx[2]) === 1;
        const isPrimary = String(idx[3]) === 'pk';

        const idxColsRes = this.db.exec(`PRAGMA index_info("${idxName}");`);
        const idxCols = (idxColsRes[0]?.values || []).map(v => String(v[2]));

        indexes.push({
          name: idxName,
          columns: idxCols,
          isUnique,
          isPrimary
        });
      }
      totalIdx += indexes.length;

      const primaryKeys = [];
      const columns = colValues.map(c => {
        const colName = String(c[1]);
        const dataType = String(c[2] || 'TEXT').toUpperCase();
        const isNotNull = Number(c[3]) === 1;
        const defaultValue = c[4];
        const isPk = Number(c[5]) > 0;
        const isFk = foreignKeys.some(f => f.columnName === colName);

        if (isPk) {
          primaryKeys.push(colName);
        }

        return {
          name: colName,
          dataType,
          isNullable: !isNotNull,
          isPrimaryKey: isPk,
          isForeignKey: isFk,
          defaultValue: defaultValue !== null ? String(defaultValue) : undefined
        };
      });

      if (primaryKeys.length === 0) {
        const uniqueIdIdx = indexes.find(i => i.isPrimary) ||
          indexes.find(i => i.isUnique && (i.columns.includes('id') || i.name.toLowerCase().includes('_id') || i.name.toLowerCase().includes('_pk')));
        if (uniqueIdIdx && uniqueIdIdx.columns.length > 0) {
          primaryKeys.push(...uniqueIdIdx.columns);
          for (const col of columns) {
            if (uniqueIdIdx.columns.includes(col.name)) {
              col.isPrimaryKey = true;
            }
          }
        }
      }

      totalCols += columns.length;

      tables.push({
        name: tableName,
        type: 'table',
        rowCount,
        columns,
        indexes,
        primaryKey: primaryKeys,
        foreignKeys,
        sampleRows
      });
    }

    return {
      tables,
      databaseName: this.databaseName,
      databaseType: 'sqlite',
      extractedAt: new Date().toISOString(),
      summary: {
        totalTables: tables.length,
        totalColumns: totalCols,
        totalIndexes: totalIdx,
        totalForeignKeys: totalFks,
        totalEstimatedRows: totalRows
      }
    };
  }

  async profileTable(tableName, maxRows = 500) {
    if (!this.db) await this.connect();
    if (!this.db) throw new Error('Database not connected');

    const totalCountRes = this.db.exec(`SELECT COUNT(*) FROM "${tableName}";`);
    const totalRows = Number(totalCountRes[0]?.values[0]?.[0] || 0);

    const sampleRes = this.db.exec(`SELECT * FROM "${tableName}" LIMIT ${Math.min(maxRows, 1000)};`);
    if (!sampleRes[0]) {
      return { nullCounts: {}, distinctCounts: {}, sampleRows: [], totalRows };
    }

    const columns = sampleRes[0].columns;
    const values = sampleRes[0].values;
    const nullCounts = {};
    const distinctSets = {};

    columns.forEach(col => {
      nullCounts[col] = 0;
      distinctSets[col] = new Set();
    });

    const sampleRows = [];

    for (const rowVals of values) {
      const rowObj = {};
      columns.forEach((col, i) => {
        const val = rowVals[i];
        rowObj[col] = val;
        if (val === null || val === undefined || val === '') {
          nullCounts[col]++;
        } else {
          distinctSets[col].add(val);
        }
      });
      sampleRows.push(rowObj);
    }

    const distinctCounts = {};
    columns.forEach(col => {
      distinctCounts[col] = distinctSets[col].size;
    });

    return {
      nullCounts,
      distinctCounts,
      sampleRows: sampleRows.slice(0, 50),
      totalRows
    };
  }

  async executeQuery(query, options) {
    if (!this.db) await this.connect();
    if (!this.db) throw new Error('Database not connected');

    const limit = options?.maxRows || 200;
    const startTime = performance.now();

    const trimmed = query.trim().toUpperCase();
    if (
      trimmed.startsWith('DROP ') ||
      trimmed.startsWith('DELETE ') ||
      trimmed.startsWith('TRUNCATE ') ||
      trimmed.startsWith('ALTER ') ||
      trimmed.startsWith('UPDATE ') ||
      trimmed.startsWith('INSERT ')
    ) {
      throw new Error('Direct execution of data modification queries is blocked in Read-Only mode. Please use the Safe Recommendation & Approval Center.');
    }

    const res = this.db.exec(query);
    const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;

    if (!res[0]) {
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        executionTimeMs
      };
    }

    const columns = res[0].columns;
    const allRows = res[0].values.map(rowVals => {
      const row = {};
      columns.forEach((col, i) => {
        row[col] = rowVals[i];
      });
      return row;
    });

    const limitedRows = allRows.slice(0, limit);

    let chartRecommendation = 'table';
    let xAxisKey;
    let yAxisKey;

    if (columns.length === 2 && limitedRows.length > 0) {
      const col1 = columns[0];
      const col2 = columns[1];
      const val2 = limitedRows[0][col2];

      if (typeof val2 === 'number') {
        xAxisKey = col1;
        yAxisKey = col2;
        chartRecommendation = limitedRows.length <= 6 ? 'pie' : 'bar';
      }
    } else if (columns.length >= 2) {
      const numCol = columns.find(c => typeof limitedRows[0]?.[c] === 'number');
      const textCol = columns.find(c => typeof limitedRows[0]?.[c] === 'string');
      if (numCol && textCol) {
        xAxisKey = textCol;
        yAxisKey = numCol;
        chartRecommendation = 'bar';
      }
    }

    return {
      columns,
      rows: limitedRows,
      rowCount: allRows.length,
      executionTimeMs,
      chartRecommendation,
      xAxisKey,
      yAxisKey
    };
  }

  async executeModification(sqlOrOp) {
    if (!this.db) await this.connect();
    if (!this.db) throw new Error('Database not connected');

    try {
      const statements = splitSqlStatements(sqlOrOp);

      let totalAffected = 0;
      let lastMessage = 'Modification applied successfully.';

      for (const stmt of statements) {
        if (!stmt) continue;
        try {
          this.db.exec(stmt + ';');
          const changesRes = this.db.exec('SELECT changes() as changed;');
          totalAffected += Number(changesRes[0]?.values[0]?.[0] || 0);
        } catch (stmtErr) {
          if (/duplicate column name|already exists|table .* already exists|index .* already exists|cannot add a PRIMARY KEY/i.test(stmtErr?.message || '')) {
            lastMessage = `Already applied on database (${stmtErr.message})`;
            continue;
          }
          throw stmtErr;
        }
      }

      this.persist();

      return {
        success: true,
        affectedRows: totalAffected,
        message: lastMessage
      };
    } catch (err) {
      if (/duplicate column name|already exists|table .* already exists|index .* already exists|cannot add a PRIMARY KEY/i.test(err?.message || '')) {
        return {
          success: true,
          affectedRows: 0,
          message: `Already applied on database (${err.message})`
        };
      }
      return {
        success: false,
        message: err?.message || 'Error executing modification'
      };
    }
  }

  async getExplainPlan(query) {
    if (!this.db) await this.connect();
    if (!this.db) throw new Error('Database not connected');

    try {
      const explainRes = this.db.exec(`EXPLAIN QUERY PLAN ${query}`);
      if (!explainRes[0]) return [];
      const cols = explainRes[0].columns;
      return explainRes[0].values.map(v => {
        const obj = {};
        cols.forEach((c, i) => {
          obj[c] = v[i];
        });
        return obj;
      });
    } catch (err) {
      return [{ error: err.message }];
    }
  }

  async benchmarkQuery(query, iterations = 3) {
    if (!this.db) await this.connect();
    if (!this.db) throw new Error('Database not connected');

    const times = [];
    for (let i = 0; i < iterations; i++) {
      const start = performance.now();
      this.db.exec(query);
      const elapsed = performance.now() - start;
      times.push(elapsed);
    }

    const minMs = Math.round(Math.min(...times) * 100) / 100;
    const maxMs = Math.round(Math.max(...times) * 100) / 100;
    const sum = times.reduce((a, b) => a + b, 0);
    const averageExecutionMs = Math.round((sum / times.length) * 100) / 100;

    return { averageExecutionMs, minMs, maxMs };
  }

  exportDatabaseBinary() {
    if (!this.db) throw new Error('Database not connected');
    const data = this.db.export();
    return Buffer.from(data);
  }
}
