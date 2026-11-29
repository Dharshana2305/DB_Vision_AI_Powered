import pg from 'pg';
import mysql from 'mysql2/promise';
import { BaseDatabaseAdapter } from './DatabaseAdapter.js';
import { validateReadOnlySQL } from '../utils/sqlSecurity.js';
import { decryptCredential } from '../utils/crypto.js';
import { splitSqlStatements } from '../utils/sqlSplit.js';

export class PostgreSQLAdapter extends BaseDatabaseAdapter {
  constructor(config) {
    super('postgres');
    this.config = config || {};
    this.client = null;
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
      supportedConnectionTypes: ['credentials', 'connectionString']
    };
  }

  getClientConfig() {
    const rawPassword = this.config.password ? decryptCredential(this.config.password) : undefined;
    if (this.config.connectionString) {
      return { connectionString: this.config.connectionString };
    }
    return {
      host: this.config.host || 'localhost',
      port: Number(this.config.port) || 5432,
      user: this.config.username || 'postgres',
      password: rawPassword,
      database: this.config.databaseName || this.config.database || 'postgres',
      connectionTimeoutMillis: 5000
    };
  }

  async connect() {
    try {
      if (this.client) {
        await this.disconnect();
      }
      this.client = new pg.Client(this.getClientConfig());
      await this.client.connect();
      return true;
    } catch (err) {
      console.error('PostgreSQL Connection Error:', err.message);
      this.client = null;
      throw new Error(`PostgreSQL connection failed: ${err.message}`);
    }
  }

  async disconnect() {
    if (this.client) {
      try {
        await this.client.end();
      } catch {
        // ignore
      }
      this.client = null;
    }
  }

  async testConnection() {
    const start = performance.now();
    try {
      if (!this.client) {
        await this.connect();
      }
      const res = await this.client.query('SELECT version();');
      const version = res.rows[0]?.version || 'PostgreSQL';
      const latencyMs = Math.round(performance.now() - start);

      const dbName = this.config.databaseName || this.config.database || 'postgres';
      return {
        success: true,
        message: `Successfully connected to PostgreSQL database "${dbName}"`,
        latencyMs,
        serverVersion: version.split(' ')[0] + ' ' + (version.split(' ')[1] || '')
      };
    } catch (err) {
      return {
        success: false,
        message: err.message || 'PostgreSQL connection test failed',
        latencyMs: Math.round(performance.now() - start)
      };
    }
  }

  async extractSchema() {
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');

    const dbName = this.config.databaseName || this.config.database || 'postgres';

    // 1. Get user tables
    const tablesRes = await this.client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `);

    const tables = [];
    let totalCols = 0;
    let totalIdx = 0;
    let totalFks = 0;
    let totalRows = 0;

    for (const row of tablesRes.rows) {
      const tableName = row.table_name;

      // 2. Fetch Columns
      const colRes = await this.client.query(`
        SELECT column_name, data_type, is_nullable, column_default, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1
        ORDER BY ordinal_position;
      `, [tableName]);

      // 3. Fetch Primary Keys
      const pkRes = await this.client.query(`
        SELECT kcu.column_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name
          AND tc.table_schema = kcu.table_schema
        WHERE tc.constraint_type = 'PRIMARY KEY'
          AND tc.table_schema = 'public'
          AND tc.table_name = $1;
      `, [tableName]);

      const primaryKeyColumns = pkRes.rows.map(r => r.column_name);

      // 4. Fetch Foreign Keys
      const fkRes = await this.client.query(`
        SELECT
          kcu.column_name,
          ccu.table_name AS foreign_table_name,
          ccu.column_name AS foreign_column_name,
          rc.update_rule,
          rc.delete_rule
        FROM information_schema.table_constraints AS tc
        JOIN information_schema.key_column_usage AS kcu
          ON tc.constraint_name = kcu.constraint_name
          AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage AS ccu
          ON ccu.constraint_name = tc.constraint_name
          AND ccu.table_schema = tc.table_schema
        JOIN information_schema.referential_constraints AS rc
          ON rc.constraint_name = tc.constraint_name
        WHERE tc.constraint_type = 'FOREIGN KEY'
          AND tc.table_schema = 'public'
          AND tc.table_name = $1;
      `, [tableName]);

      const foreignKeys = fkRes.rows.map(r => ({
        columnName: r.column_name,
        referencedTable: r.foreign_table_name,
        referencedColumn: r.foreign_column_name,
        onUpdate: r.update_rule,
        onDelete: r.delete_rule,
        inferred: false,
        confidence: 100
      }));
      totalFks += foreignKeys.length;

      // 5. Fetch Indexes with accurate column extraction
      let indexes = [];
      try {
        const catRes = await this.client.query(`
          SELECT
            i.relname AS index_name,
            a.attname AS column_name,
            ix.indisunique AS is_unique,
            ix.indisprimary AS is_primary
          FROM pg_class t
          JOIN pg_index ix ON t.oid = ix.indrelid
          JOIN pg_class i ON i.oid = ix.indexrelid
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
          JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname = 'public' AND t.relname = $1
          ORDER BY i.relname, array_position(ix.indkey, a.attnum);
        `, [tableName]);

        const idxMap = {};
        for (const r of catRes.rows) {
          if (!idxMap[r.index_name]) {
            idxMap[r.index_name] = {
              name: r.index_name,
              columns: [],
              isUnique: Boolean(r.is_unique),
              isPrimary: Boolean(r.is_primary)
            };
          }
          idxMap[r.index_name].columns.push(r.column_name);
        }
        indexes = Object.values(idxMap);
      } catch (_catErr) {
        // Fallback: parse indexdef from pg_indexes
        const idxRes = await this.client.query(`
          SELECT indexname, indexdef
          FROM pg_indexes
          WHERE schemaname = 'public' AND tablename = $1;
        `, [tableName]);

        indexes = idxRes.rows.map(r => {
          let cols = [];
          const match = r.indexdef.match(/\((.+)\)[^)]*$/);
          if (match && match[1]) {
            cols = match[1].split(',').map(c => c.trim().replace(/["`]/g, ''));
          }
          if (cols.length === 0) cols = [tableName];
          return {
            name: r.indexname,
            columns: cols,
            isUnique: r.indexdef.toUpperCase().includes('UNIQUE'),
            isPrimary: r.indexname.endsWith('_pkey')
          };
        });
      }
      totalIdx += indexes.length;

      // 6. Row count & Sample Rows
      let rowCount = 0;
      let sampleRows = [];

      try {
        const countRes = await this.client.query(`SELECT COUNT(*) FROM "${tableName}";`);
        rowCount = parseInt(countRes.rows[0].count, 10) || 0;
        totalRows += rowCount;

        const sampleRes = await this.client.query(`SELECT * FROM "${tableName}" LIMIT 10;`);
        sampleRows = sampleRes.rows;
      } catch {
        // ignore
      }

      const columns = colRes.rows.map(c => {
        const isPk = primaryKeyColumns.includes(c.column_name);
        const isFk = foreignKeys.some(f => f.columnName === c.column_name);

        return {
          name: c.column_name,
          dataType: c.data_type.toUpperCase(),
          isNullable: c.is_nullable === 'YES',
          isPrimaryKey: isPk,
          isForeignKey: isFk,
          defaultValue: c.column_default
        };
      });
      totalCols += columns.length;

      tables.push({
        name: tableName,
        type: 'table',
        rowCount,
        columns,
        indexes,
        primaryKey: primaryKeyColumns,
        foreignKeys,
        sampleRows
      });
    }

    return {
      tables,
      databaseName: dbName,
      databaseType: 'postgres',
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
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');

    const countRes = await this.client.query(`SELECT COUNT(*) FROM "${tableName}";`);
    const totalRows = parseInt(countRes.rows[0].count, 10) || 0;

    const sampleRes = await this.client.query(`SELECT * FROM "${tableName}" LIMIT $1;`, [Math.min(maxRows, 500)]);
    const sampleRows = sampleRes.rows;

    const nullCounts = {};
    const distinctCounts = {};

    if (sampleRows.length > 0) {
      const keys = Object.keys(sampleRows[0]);
      keys.forEach(k => {
        nullCounts[k] = sampleRows.filter(r => r[k] === null || r[k] === undefined).length;
        distinctCounts[k] = new Set(sampleRows.map(r => r[k])).size;
      });
    }

    return { nullCounts, distinctCounts, sampleRows: sampleRows.slice(0, 50), totalRows };
  }

  async executeQuery(query, options) {
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');

    const validation = validateReadOnlySQL(query);
    if (!validation.isSafe) {
      throw new Error(`Read-Only Execution Blocked: ${validation.reason}`);
    }

    const start = performance.now();
    const res = await this.client.query(query);
    const executionTimeMs = Math.round((performance.now() - start) * 100) / 100;

    const fields = res.fields ? res.fields.map(f => f.name) : (res.rows[0] ? Object.keys(res.rows[0]) : []);
    const limit = options?.maxRows || 200;
    const rows = res.rows.slice(0, limit);

    return {
      columns: fields,
      rows,
      rowCount: res.rowCount || res.rows.length,
      executionTimeMs
    };
  }

  async executeModification(sqlOrOp) {
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');

    // Execute statement by statement so every failure is reported precisely
    const ALREADY = new Set(['42P07', '42701', '42710', '42P16']); // relation/column/object exists, multiple primary keys
    let affected = 0;
    let skipped = 0;
    for (const statement of splitSqlStatements(String(sqlOrOp))) {
      try {
        const res = await this.client.query(statement);
        affected += res.rowCount || 0;
      } catch (err) {
        if (ALREADY.has(err.code)) {
          skipped++;
          continue;
        }
        return { success: false, message: `${err.message} [${statement.slice(0, 140).replace(/\s+/g, ' ')}]` };
      }
    }
    return {
      success: true,
      affectedRows: affected,
      message: skipped > 0 ? `PostgreSQL: applied (${skipped} object(s) already existed).` : 'PostgreSQL database modification executed successfully.'
    };
  }

  /**
   * Creates a full copy of the connected database (schema + data) as a new database on the same server.
   * Tries a native TEMPLATE copy first, falls back to a table-by-table copy when the source is in use.
   */
  async cloneDatabase(newDb) {
    const src = this.config.databaseName || this.config.database || 'postgres';
    const base = this.getClientConfig();
    if (base.connectionString) {
      throw new Error('Copying a database that is connected through a connection string is not supported. Reconnect using host, port and credentials.');
    }
    const quoted = id => `"${String(id).replace(/"/g, '""')}"`;
    await this.disconnect();

    let admin;
    for (const maintenance of ['postgres', 'template1']) {
      try {
        admin = new pg.Client({ ...base, database: maintenance });
        await admin.connect();
        break;
      } catch {
        admin = undefined;
      }
    }
    if (!admin) {
      await this.connect().catch(() => {});
      throw new Error('Could not open a maintenance connection (database "postgres") to create the copy. The user needs the CREATEDB privilege.');
    }

    let manual = false;
    try {
      try {
        await admin.query(`CREATE DATABASE ${quoted(newDb)} TEMPLATE ${quoted(src)}`);
      } catch (e) {
        if (e.code === '42P04') throw new Error(`Database "${newDb}" already exists.`);
        if (e.code === '55006') {
          // source is being used by other sessions -> create empty and copy table by table
          await admin.query(`CREATE DATABASE ${quoted(newDb)}`);
          manual = true;
        } else {
          throw new Error(`Could not create database "${newDb}": ${e.message}`);
        }
      }
    } finally {
      await admin.end().catch(() => {});
    }

    let warnings = [];
    try {
      if (manual) warnings = await this.copyDatabaseManually(src, newDb, base);
    } finally {
      await this.connect().catch(() => {});
    }
    return { databaseName: newDb, database: newDb, warnings };
  }

  async copyDatabaseManually(src, newDb, base) {
    const q = id => `"${String(id).replace(/"/g, '""')}"`;
    const from = new pg.Client({ ...base, database: src });
    const to = new pg.Client({ ...base, database: newDb });
    const warnings = [];
    await from.connect();
    await to.connect();
    try {
      // enum types
      const enums = await from.query(`
        SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
        FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' GROUP BY t.typname`);
      for (const en of enums.rows) {
        await to.query(`CREATE TYPE ${q(en.typname)} AS ENUM (${en.labels.map(l => `'${String(l).replace(/'/g, "''")}'`).join(', ')})`);
      }

      const tables = (await from.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`)).rows.map(r => r.table_name);
      const sequences = [];

      for (const table of tables) {
        const cols = (await from.query(`
          SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull,
                 pg_get_expr(d.adbin, d.adrelid) AS def, a.attidentity AS identity
          FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
          LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE n.nspname = 'public' AND c.relname = $1 AND a.attnum > 0 AND NOT a.attisdropped
          ORDER BY a.attnum`, [table])).rows;

        const defs = [];
        for (const c of cols) {
          let def = `${q(c.name)} ${c.type}`;
          if (c.identity) {
            def += ' GENERATED BY DEFAULT AS IDENTITY';
          } else if (c.def) {
            const seq = c.def.match(/nextval\('([^']+)'::regclass\)/);
            if (seq) {
              const seqName = seq[1].replace(/^public\./, '').replace(/"/g, '');
              await to.query(`CREATE SEQUENCE IF NOT EXISTS ${q(seqName)}`);
              sequences.push({ seqName, table, column: c.name });
            }
            def += ` DEFAULT ${c.def}`;
          }
          if (c.notnull) def += ' NOT NULL';
          defs.push(def);
        }
        await to.query(`CREATE TABLE ${q(table)} (${defs.join(', ')})`);

        // copy rows in batches
        const names = cols.map(c => c.name);
        const batch = Math.max(1, Math.min(500, Math.floor(60000 / Math.max(1, names.length))));
        for (let offset = 0; ; offset += batch) {
          const rows = (await from.query(`SELECT * FROM ${q(table)} ORDER BY ctid LIMIT ${batch} OFFSET ${offset}`)).rows;
          if (rows.length === 0) break;
          const params = [];
          const tuples = rows.map(r => `(${names.map(n => { params.push(r[n]); return `$${params.length}`; }).join(', ')})`);
          await to.query(`INSERT INTO ${q(table)} (${names.map(q).join(', ')}) VALUES ${tuples.join(', ')}`, params);
          if (rows.length < batch) break;
        }
      }

      for (const s of sequences) {
        try {
          await to.query(`SELECT setval('${q(s.seqName).replace(/'/g, "''")}', COALESCE((SELECT MAX(${q(s.column)}) FROM ${q(s.table)}), 1))`);
        } catch (e) { warnings.push(`sequence ${s.seqName}: ${e.message}`); }
      }

      // constraints (PK / UNIQUE / CHECK first, foreign keys last)
      const cons = (await from.query(`
        SELECT (SELECT relname FROM pg_class WHERE oid = conrelid) AS tbl, conname, contype, pg_get_constraintdef(oid) AS def
        FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype IN ('p','u','c','f')
        ORDER BY CASE contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'c' THEN 3 ELSE 4 END`)).rows;
      for (const c of cons) {
        try {
          await to.query(`ALTER TABLE ${q(c.tbl)} ADD CONSTRAINT ${q(c.conname)} ${c.def}`);
        } catch (e) { warnings.push(`constraint ${c.conname}: ${e.message}`); }
      }

      // plain indexes
      const idx = (await from.query(`
        SELECT indexdef FROM pg_indexes WHERE schemaname = 'public'
          AND indexname NOT IN (SELECT conname FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype IN ('p','u'))`)).rows;
      for (const i of idx) {
        try { await to.query(i.indexdef); } catch (e) { warnings.push(`index: ${e.message}`); }
      }
    } finally {
      await from.end().catch(() => {});
      await to.end().catch(() => {});
    }
    return warnings;
  }

  async getExplainPlan(query) {
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');
    const res = await this.client.query(`EXPLAIN ANALYZE ${query}`);
    return res.rows;
  }
}

export class MySQLAdapter extends BaseDatabaseAdapter {
  constructor(config) {
    super('mysql');
    this.config = config || {};
    this.connection = null;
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
      supportedConnectionTypes: ['credentials', 'connectionString']
    };
  }

  getConnectionConfig() {
    const rawPassword = this.config.password ? decryptCredential(this.config.password) : undefined;
    if (this.config.connectionString) {
      return this.config.connectionString;
    }
    return {
      host: this.config.host || 'localhost',
      port: Number(this.config.port) || 3306,
      user: this.config.username || 'root',
      password: rawPassword,
      database: this.config.databaseName || this.config.database,
      connectTimeout: 5000
    };
  }

  async connect() {
    try {
      if (this.connection) {
        await this.disconnect();
      }
      this.connection = await mysql.createConnection(this.getConnectionConfig());
      return true;
    } catch (err) {
      console.error('MySQL Connection Error:', err.message);
      this.connection = null;
      throw new Error(`MySQL connection failed: ${err.message}`);
    }
  }

  async disconnect() {
    if (this.connection) {
      try {
        await this.connection.end();
      } catch {
        // ignore
      }
      this.connection = null;
    }
  }

  async testConnection() {
    const start = performance.now();
    try {
      if (!this.connection) {
        await this.connect();
      }
      const [rows] = await this.connection.query('SELECT VERSION() as version;');
      const version = rows[0]?.version || 'MySQL';
      const latencyMs = Math.round(performance.now() - start);

      const dbName = this.config.databaseName || this.config.database || 'mysql';
      return {
        success: true,
        message: `Successfully connected to MySQL database "${dbName}"`,
        latencyMs,
        serverVersion: `MySQL v${version}`
      };
    } catch (err) {
      return {
        success: false,
        message: err.message || 'MySQL connection test failed',
        latencyMs: Math.round(performance.now() - start)
      };
    }
  }

  async extractSchema() {
    if (!this.connection) await this.connect();
    if (!this.connection) throw new Error('Database not connected');

    const dbName = this.config.databaseName || this.config.database || 'mysql';

    // 1. Get Tables
    const [tablesRows] = await this.connection.query(
      `SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`,
      [dbName]
    );

    const tables = [];
    let totalCols = 0;
    let totalIdx = 0;
    let totalFks = 0;
    let totalRows = 0;

    for (const row of tablesRows) {
      const tableName = row.TABLE_NAME;

      // 2. Fetch Columns
      const [colRows] = await this.connection.query(
        `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY 
         FROM information_schema.COLUMNS 
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION`,
        [dbName, tableName]
      );

      // 3. Fetch Foreign Keys
      const [fkRows] = await this.connection.query(
        `SELECT COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME 
         FROM information_schema.KEY_COLUMN_USAGE 
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL`,
        [dbName, tableName]
      );

      const foreignKeys = fkRows.map(r => ({
        columnName: r.COLUMN_NAME,
        referencedTable: r.REFERENCED_TABLE_NAME,
        referencedColumn: r.REFERENCED_COLUMN_NAME,
        inferred: false,
        confidence: 100
      }));
      totalFks += foreignKeys.length;

      // 4. Primary key columns
      const primaryKeys = colRows.filter(c => c.COLUMN_KEY === 'PRI').map(c => c.COLUMN_NAME);

      // 5. Indexes
      const [idxRows] = await this.connection.query(
        `SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
        [dbName, tableName]
      );

      const indexMap = {};
      idxRows.forEach(r => {
        if (!indexMap[r.INDEX_NAME]) indexMap[r.INDEX_NAME] = [];
        indexMap[r.INDEX_NAME].push(r.COLUMN_NAME);
      });

      const indexes = Object.entries(indexMap).map(([name, cols]) => ({
        name,
        columns: cols,
        isUnique: name === 'PRIMARY' || idxRows.some(r => r.INDEX_NAME === name && r.NON_UNIQUE === 0),
        isPrimary: name === 'PRIMARY'
      }));
      totalIdx += indexes.length;

      // 6. Sample Rows & Count
      let rowCount = 0;
      let sampleRows = [];

      try {
        const [countRes] = await this.connection.query(`SELECT COUNT(*) as count FROM \`${tableName}\``);
        rowCount = countRes[0]?.count || 0;
        totalRows += rowCount;

        const [sampleRes] = await this.connection.query(`SELECT * FROM \`${tableName}\` LIMIT 10`);
        sampleRows = sampleRes;
      } catch {
        // ignore
      }

      const columns = colRows.map(c => ({
        name: c.COLUMN_NAME,
        dataType: c.DATA_TYPE.toUpperCase(),
        isNullable: c.IS_NULLABLE === 'YES',
        isPrimaryKey: c.COLUMN_KEY === 'PRI',
        isForeignKey: foreignKeys.some(f => f.columnName === c.COLUMN_NAME),
        defaultValue: c.COLUMN_DEFAULT
      }));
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
      databaseName: dbName,
      databaseType: 'mysql',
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
    if (!this.connection) await this.connect();
    if (!this.connection) throw new Error('Database not connected');

    const [countRes] = await this.connection.query(`SELECT COUNT(*) as count FROM \`${tableName}\``);
    const totalRows = countRes[0]?.count || 0;

    const [sampleRows] = await this.connection.query(`SELECT * FROM \`${tableName}\` LIMIT ?`, [Math.min(maxRows, 500)]);

    const nullCounts = {};
    const distinctCounts = {};

    if (sampleRows.length > 0) {
      const keys = Object.keys(sampleRows[0]);
      keys.forEach(k => {
        nullCounts[k] = sampleRows.filter(r => r[k] === null || r[k] === undefined).length;
        distinctCounts[k] = new Set(sampleRows.map(r => r[k])).size;
      });
    }

    return { nullCounts, distinctCounts, sampleRows: sampleRows.slice(0, 50), totalRows };
  }

  async executeQuery(query, options) {
    if (!this.connection) await this.connect();
    if (!this.connection) throw new Error('Database not connected');

    const validation = validateReadOnlySQL(query);
    if (!validation.isSafe) {
      throw new Error(`Read-Only Execution Blocked: ${validation.reason}`);
    }

    const start = performance.now();
    const [rows, fields] = await this.connection.query(query);
    const executionTimeMs = Math.round((performance.now() - start) * 100) / 100;

    const colNames = fields ? fields.map(f => f.name) : (rows[0] ? Object.keys(rows[0]) : []);
    const limit = options?.maxRows || 200;

    return {
      columns: colNames,
      rows: (Array.isArray(rows) ? rows : []).slice(0, limit),
      rowCount: Array.isArray(rows) ? rows.length : 0,
      executionTimeMs
    };
  }

  async executeModification(sqlOrOp) {
    if (!this.connection) await this.connect();
    if (!this.connection) throw new Error('Database not connected');

    // mysql2 rejects multi-statement strings by default: run one statement at a time
    const ALREADY = new Set([1050, 1060, 1061, 1068, 1091]); // table/column/key exists, multiple PK, can't drop (missing)
    let affected = 0;
    let skipped = 0;

    for (const original of splitSqlStatements(String(sqlOrOp))) {
      let statement = original;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const [result] = await this.connection.query(statement);
          affected += result?.affectedRows || 0;
          break;
        } catch (err) {
          if (ALREADY.has(err.errno)) {
            skipped++;
            break;
          }
          // TEXT/BLOB columns need a key prefix length in MySQL indexes
          const blob = err.errno === 1170 && String(err.message).match(/column '([^']+)'/i);
          if (blob && /^CREATE\s+(UNIQUE\s+)?INDEX/i.test(statement)) {
            statement = statement.replace(new RegExp('`' + blob[1] + '`(?!\\()'), '`' + blob[1] + '`(191)');
            continue;
          }
          // incompatible foreign key definition: create the table without the constraint
          if ([1215, 1822, 3780, 1005].includes(err.errno) && /^CREATE\s+TABLE/i.test(statement) && /FOREIGN\s+KEY/i.test(statement)) {
            statement = statement.replace(/,\s*FOREIGN\s+KEY\s*\([^)]*\)\s*REFERENCES\s*[^,)]+\([^)]*\)/i, '');
            continue;
          }
          return { success: false, message: `${err.message} [${original.slice(0, 140).replace(/\s+/g, ' ')}]` };
        }
      }
    }
    return {
      success: true,
      affectedRows: affected,
      message: skipped > 0 ? `MySQL: applied (${skipped} object(s) already existed).` : 'MySQL modification applied successfully.'
    };
  }

  /** Copies the connected database (schema, data, views) into a new database on the same server. */
  async cloneDatabase(newDb) {
    if (!this.connection) await this.connect();
    const cfg = this.getConnectionConfig();
    if (typeof cfg === 'string') {
      throw new Error('Copying a database that is connected through a connection string is not supported. Reconnect using host, port and credentials.');
    }
    const src = cfg.database;
    if (!src) throw new Error('No database name is configured for this connection.');
    const q = id => `\`${String(id).replace(/`/g, '``')}\``;

    try {
      await this.connection.query(`CREATE DATABASE ${q(newDb)} CHARACTER SET utf8mb4`);
    } catch (e) {
      if (e.errno === 1007) throw new Error(`Database "${newDb}" already exists.`);
      throw new Error(`Could not create database "${newDb}": ${e.message}. The MySQL user needs the CREATE privilege.`);
    }

    const to = await mysql.createConnection({ ...cfg, database: newDb });
    const warnings = [];
    try {
      await to.query('SET FOREIGN_KEY_CHECKS = 0');
      const [rows] = await this.connection.query('SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [src]);
      const baseTables = rows.filter(r => r.type === 'BASE TABLE').map(r => r.name);
      const views = rows.filter(r => r.type === 'VIEW').map(r => r.name);

      for (const t of baseTables) {
        const [[ddl]] = await this.connection.query(`SHOW CREATE TABLE ${q(src)}.${q(t)}`);
        await to.query(ddl['Create Table']);
      }
      for (const t of baseTables) {
        try {
          await to.query(`INSERT INTO ${q(newDb)}.${q(t)} SELECT * FROM ${q(src)}.${q(t)}`);
        } catch (e) { warnings.push(`data of ${t}: ${e.message}`); }
      }
      for (const v of views) {
        try {
          const [[ddl]] = await this.connection.query(`SHOW CREATE VIEW ${q(src)}.${q(v)}`);
          let text = ddl['Create View'].replace(/DEFINER=`[^`]*`@`[^`]*`\s*/i, '').replace(/ALGORITHM=\w+\s*/i, '').replace(/SQL SECURITY \w+\s*/i, '');
          text = text.split(`${q(src)}.`).join(`${q(newDb)}.`);
          await to.query(text);
        } catch (e) { warnings.push(`view ${v}: ${e.message}`); }
      }
      await to.query('SET FOREIGN_KEY_CHECKS = 1');
    } finally {
      await to.end().catch(() => {});
    }
    return { databaseName: newDb, database: newDb, warnings };
  }

  async getExplainPlan(query) {
    if (!this.connection) await this.connect();
    if (!this.connection) throw new Error('Database not connected');
    const [rows] = await this.connection.query(`EXPLAIN ${query}`);
    return rows;
  }
}

export class MariaDBAdapter extends MySQLAdapter {
  constructor(config) {
    super(config);
    this.type = 'mariadb';
  }
}
