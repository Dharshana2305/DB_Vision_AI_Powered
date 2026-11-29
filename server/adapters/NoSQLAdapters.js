import { MongoClient } from 'mongodb';
import { BaseDatabaseAdapter } from './DatabaseAdapter.js';
import { decryptCredential } from '../utils/crypto.js';

export class MongoDBAdapter extends BaseDatabaseAdapter {
  constructor(config) {
    super('mongodb');
    this.config = config || {};
    this.client = null;
  }

  getCapabilities() {
    return {
      supportsSQL: false,
      supportsNoSQL: true,
      supportsForeignKeys: false,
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

  /** Database name from config, or from the path of a pasted connection string (Atlas / Compass). */
  getDbName(fallback = 'test') {
    const explicit = this.config.databaseName || this.config.database;
    if (explicit) return explicit;
    const uri = this.config.connectionString;
    if (uri) {
      const m = String(uri).match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^/?]+)/i);
      if (m && m[1]) return decodeURIComponent(m[1]);
    }
    return fallback;
  }

  getConnectionString() {
    if (this.config.connectionString) return this.config.connectionString;
    const rawPass = this.config.password ? decryptCredential(this.config.password) : undefined;
    const host = this.config.host || 'localhost';
    const port = Number(this.config.port) || 27017;
    const db = this.getDbName('admin');

    // Username/password are optional: local MongoDB (Compass) usually runs without authentication
    if (this.config.username && rawPass) {
      // authSource keeps authentication on the original database when working on a copy
      const authSource = this.config.authSource ? `?authSource=${encodeURIComponent(this.config.authSource)}` : '';
      return `mongodb://${encodeURIComponent(this.config.username)}:${encodeURIComponent(rawPass)}@${host}:${port}/${db}${authSource}`;
    }
    return `mongodb://${host}:${port}/${db}`;
  }

  async connect() {
    try {
      if (this.client) await this.disconnect();
      const uri = this.getConnectionString();
      this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
      await this.client.connect();
      return true;
    } catch (err) {
      console.error('MongoDB Connection Error:', err.message);
      this.client = null;
      throw new Error(`MongoDB connection failed: ${err.message}`);
    }
  }

  async disconnect() {
    if (this.client) {
      try {
        await this.client.close();
      } catch {
        // ignore
      }
      this.client = null;
    }
  }

  async testConnection() {
    const start = performance.now();
    try {
      if (!this.client) await this.connect();
      const db = this.client.db(this.getDbName('admin'));
      await db.command({ ping: 1 });
      let version = '';
      try {
        const info = await db.admin().buildInfo();
        version = info.version;
      } catch {
        // restricted Atlas users may not be allowed to read build info
      }
      const latencyMs = Math.round(performance.now() - start);

      return {
        success: true,
        message: `Successfully connected to MongoDB${version ? ` server v${version}` : ''}`,
        latencyMs,
        serverVersion: version ? `MongoDB v${version}` : 'MongoDB'
      };
    } catch (err) {
      return {
        success: false,
        message: err.message || 'MongoDB connection failed',
        latencyMs: Math.round(performance.now() - start)
      };
    }
  }

  async extractSchema() {
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');

    const dbName = this.getDbName('test');
    const db = this.client.db(dbName);

    const collections = await db.listCollections().toArray();
    const tables = [];
    let totalCols = 0;
    let totalIdx = 0;
    let totalFks = 0;
    let totalRows = 0;

    for (const colInfo of collections) {
      const colName = colInfo.name;
      if (colName.startsWith('system.')) continue;

      const collection = db.collection(colName);
      const rowCount = await collection.countDocuments();
      totalRows += rowCount;

      const sampleDocs = await collection.find({}).limit(20).toArray();

      let indexes = [];
      try {
        const rawIndexes = await collection.listIndexes().toArray();
        indexes = rawIndexes.map(idx => ({
          name: idx.name,
          columns: Object.keys(idx.key),
          isUnique: Boolean(idx.unique),
          isPrimary: idx.name === '_id_'
        }));
        totalIdx += indexes.length;
      } catch {
        // ignore
      }

      const columnMap = {};
      sampleDocs.forEach(doc => {
        Object.entries(doc).forEach(([key, val]) => {
          let dataType = 'Unknown';
          if (val === null || val === undefined) dataType = 'Null';
          else if (Array.isArray(val)) dataType = 'Array';
          else if (val instanceof Date) dataType = 'Date';
          else if (typeof val === 'object') dataType = val._bsontype ? val._bsontype : 'Object';
          else dataType = typeof val === 'number' ? (Number.isInteger(val) ? 'Integer' : 'Double') : typeof val;

          if (!columnMap[key]) {
            columnMap[key] = { dataType: dataType.toUpperCase(), isNullable: false };
          }
        });
      });

      const columns = Object.entries(columnMap).map(([name, info]) => ({
        name,
        dataType: info.dataType,
        isNullable: name !== '_id',
        isPrimaryKey: name === '_id',
        isForeignKey: name.endsWith('Id') || name.endsWith('_id')
      }));
      totalCols += columns.length;

      const foreignKeys = columns
        .filter(c => c.isForeignKey && c.name !== '_id')
        .map(c => {
          const targetTable = c.name.replace(/Id$|_id$/i, '') + 's';
          return {
            columnName: c.name,
            referencedTable: targetTable,
            referencedColumn: '_id',
            inferred: true,
            confidence: 85,
            reason: `Field '${c.name}' follows convention matching '${targetTable}' collection primary key`
          };
        });
      totalFks += foreignKeys.length;

      tables.push({
        name: colName,
        type: 'collection',
        rowCount,
        columns,
        indexes,
        primaryKey: ['_id'],
        foreignKeys,
        sampleRows: sampleDocs.slice(0, 10).map(d => JSON.parse(JSON.stringify(d)))
      });
    }

    return {
      tables,
      databaseName: dbName,
      databaseType: 'mongodb',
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

    const dbName = this.getDbName('test');
    const collection = this.client.db(dbName).collection(tableName);
    const totalRows = await collection.countDocuments();
    const sampleDocs = await collection.find({}).limit(Math.min(maxRows, 500)).toArray();

    const nullCounts = {};
    const distinctCounts = {};

    if (sampleDocs.length > 0) {
      const keys = new Set();
      sampleDocs.forEach(d => Object.keys(d).forEach(k => keys.add(k)));

      keys.forEach(k => {
        nullCounts[k] = sampleDocs.filter(d => d[k] === null || d[k] === undefined).length;
        distinctCounts[k] = new Set(sampleDocs.map(d => JSON.stringify(d[k]))).size;
      });
    }

    return {
      nullCounts,
      distinctCounts,
      sampleRows: sampleDocs.slice(0, 50).map(d => JSON.parse(JSON.stringify(d))),
      totalRows
    };
  }

  async executeQuery(query) {
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');

    const dbName = this.getDbName('test');
    const start = performance.now();

    let parsed;
    try {
      parsed = typeof query === 'string' ? JSON.parse(query) : query;
    } catch (err) {
      throw new Error(`Invalid MongoDB JSON query. Expected: {"collection": "name", "filter": {}, "sort": {}, "limit": 100}. Detail: ${err.message}`);
    }

    const colName = parsed.collection || parsed.table;
    if (!colName) throw new Error('MongoDB query JSON must specify a "collection" attribute.');
    const collection = this.client.db(dbName).collection(colName);

    let docs;
    if (Array.isArray(parsed.pipeline)) {
      // Read-only aggregation (write stages are rejected)
      if (parsed.pipeline.some(st => st && (st.$out || st.$merge))) throw new Error('Aggregation stages $out and $merge are not allowed.');
      docs = await collection.aggregate(parsed.pipeline).limit(Math.min(Number(parsed.limit) || 100, 1000)).toArray();
    } else {
      let cursor = collection.find(parsed.filter || {}, parsed.projection ? { projection: parsed.projection } : undefined);
      if (parsed.sort) cursor = cursor.sort(parsed.sort);
      docs = await cursor.limit(Math.min(Number(parsed.limit) || 100, 1000)).toArray();
    }

    const executionTimeMs = Math.round((performance.now() - start) * 100) / 100;
    const cleanDocs = docs.map(d => JSON.parse(JSON.stringify(d)));
    const cols = cleanDocs[0] ? Object.keys(cleanDocs[0]) : ['_id'];
    return { columns: cols, rows: cleanDocs, rowCount: cleanDocs.length, executionTimeMs };
  }

  /**
   * Query-plan analysis for the optimizer: runs explain("executionStats") and returns
   * a plain-language verdict plus a concrete createIndex suggestion.
   */
  async explainQuery(query) {
    if (!this.client) await this.connect();
    const dbName = this.getDbName('test');

    let parsed;
    try {
      parsed = typeof query === 'string' ? JSON.parse(query) : query;
    } catch (err) {
      throw new Error(`Invalid MongoDB JSON query. Expected: {"collection": "name", "filter": {}, "sort": {}}. Detail: ${err.message}`);
    }
    const colName = parsed.collection || parsed.table;
    if (!colName) throw new Error('MongoDB query JSON must specify a "collection" attribute.');

    const collection = this.client.db(dbName).collection(colName);
    const filter = parsed.filter || {};
    let cursor = collection.find(filter);
    if (parsed.sort) cursor = cursor.sort(parsed.sort);
    cursor = cursor.limit(Math.min(Number(parsed.limit) || 100, 1000));

    const plan = await cursor.explain('executionStats');
    const stats = plan.executionStats || {};

    const stages = [];
    const walk = node => {
      if (!node) return;
      stages.push(node.stage);
      if (node.inputStage) walk(node.inputStage);
      (node.inputStages || []).forEach(walk);
    };
    walk(plan.queryPlanner?.winningPlan);
    const collScan = stages.includes('COLLSCAN');
    const indexScan = stages.includes('IXSCAN');
    const sortInMemory = stages.includes('SORT');

    const filterFields = Object.keys(filter).filter(k => !k.startsWith('$'));
    const sortFields = parsed.sort ? Object.keys(parsed.sort) : [];
    const indexKeys = {};
    filterFields.forEach(f => { indexKeys[f] = 1; });
    sortFields.forEach(f => { if (!(f in indexKeys)) indexKeys[f] = parsed.sort[f] < 0 ? -1 : 1; });

    const examined = stats.totalDocsExamined ?? 0;
    const returned = stats.nReturned ?? 0;
    const issues = [];
    const suggestions = [];

    if (collScan) issues.push(`Full collection scan: ${examined} documents were read to return ${returned}.`);
    if (sortInMemory) issues.push('The sort is performed in memory because no index provides the order.');
    if (indexScan && examined > Math.max(returned * 10, 100)) issues.push(`The index is not selective: ${examined} documents examined for ${returned} returned.`);

    if ((collScan || sortInMemory) && Object.keys(indexKeys).length > 0) {
      suggestions.push({
        description: `Create an index on (${Object.keys(indexKeys).join(', ')}) in "${colName}"`,
        operation: { collection: colName, createIndex: indexKeys, options: { name: `idx_${colName}_${Object.keys(indexKeys).join('_')}` } }
      });
    }

    return {
      collection: colName,
      usesIndex: indexScan,
      stages,
      indexName: plan.queryPlanner?.winningPlan?.inputStage?.indexName,
      docsExamined: examined,
      keysExamined: stats.totalKeysExamined ?? 0,
      returned,
      executionTimeMs: stats.executionTimeMillis ?? 0,
      verdict: issues.length === 0 ? 'Efficient: the query is served by an index.' : 'Needs optimisation',
      issues,
      suggestions
    };
  }

  /** Copies every collection (documents and indexes) into a new database on the same server. */
  async cloneDatabase(newDb) {
    if (!this.client) await this.connect();
    const srcName = this.getDbName('test');
    const src = this.client.db(srcName);
    const dst = this.client.db(newDb);

    const existing = await this.client.db('admin').admin().listDatabases().catch(() => null);
    if (existing?.databases?.some(d => d.name === newDb)) {
      throw new Error(`Database "${newDb}" already exists.`);
    }

    const warnings = [];
    const collections = (await src.listCollections({}, { nameOnly: false }).toArray()).filter(c => !c.name.startsWith('system.'));
    for (const info of collections) {
      const name = info.name;
      try {
        if (info.type === 'view') {
          await dst.createCollection(name, { viewOn: info.options?.viewOn, pipeline: info.options?.pipeline || [] });
          continue;
        }
        await dst.createCollection(name);
        const cursor = src.collection(name).find({});
        let batch = [];
        for await (const doc of cursor) {
          batch.push(doc);
          if (batch.length >= 1000) {
            await dst.collection(name).insertMany(batch, { ordered: false });
            batch = [];
          }
        }
        if (batch.length) await dst.collection(name).insertMany(batch, { ordered: false });

        const indexes = await src.collection(name).listIndexes().toArray();
        for (const idx of indexes) {
          if (idx.name === '_id_') continue;
          const { key, name: idxName, v: _v, ns: _ns, ...options } = idx;
          try {
            await dst.collection(name).createIndex(key, { name: idxName, ...options });
          } catch (e) { warnings.push(`index ${idxName} on ${name}: ${e.message}`); }
        }
      } catch (e) {
        if (/not authorized|unauthorized/i.test(e.message)) {
          throw new Error(`The MongoDB user is not allowed to create database "${newDb}". Grant readWrite on it (or use a user with readWriteAnyDatabase).`);
        }
        warnings.push(`collection ${name}: ${e.message}`);
      }
    }
    return { databaseName: newDb, database: newDb, authSource: this.config.authSource || srcName, warnings };
  }

  async benchmarkQuery(query, iterations = 3) {
    const times = [];
    let rowCount = 0;
    for (let i = 0; i < iterations; i++) {
      const res = await this.executeQuery(query);
      times.push(res.executionTimeMs);
      rowCount = res.rowCount;
    }
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    return {
      iterations,
      averageExecutionMs: Math.round(avg * 100) / 100,
      minExecutionMs: Math.min(...times),
      maxExecutionMs: Math.max(...times),
      rowCount
    };
  }

  async executeModification(sqlOrOp) {
    if (!this.client) await this.connect();
    if (!this.client) throw new Error('Database not connected');

    const dbName = this.getDbName('test');
    const db = this.client.db(dbName);

    let ops;
    try {
      const parsed = typeof sqlOrOp === 'string' ? JSON.parse(sqlOrOp) : sqlOrOp;
      ops = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return { success: false, message: 'MongoDB modifications must be JSON operations (the SQL form is translated automatically for recommendations).' };
    }

    let affected = 0;
    const done = [];
    try {
      for (const op of ops) {
        const colName = op.collection;
        if (!colName) throw new Error('Each MongoDB operation must specify "collection".');
        const collection = db.collection(colName);

        if (op.createIndex) {
          await collection.createIndex(op.createIndex, op.options || {});
          affected += 1;
          done.push(`index ${op.options?.name || JSON.stringify(op.createIndex)} created on ${colName}`);
        } else if (op.dropIndex) {
          try {
            await collection.dropIndex(op.dropIndex);
            affected += 1;
            done.push(`index ${op.dropIndex} dropped from ${colName}`);
          } catch (e) {
            if (!op.ignoreMissing || !/index not found|ns not found/i.test(e.message)) throw e;
          }
        } else if (op.update) {
          const res = await collection.updateMany(op.filter || {}, op.update);
          affected += res.modifiedCount;
          done.push(`${res.modifiedCount} document(s) updated in ${colName}`);
        } else if (op.insertOne) {
          await collection.insertOne({ ...op.insertOne });
          affected += 1;
          done.push(`record inserted into ${colName}`);
        } else if (op.createCollection) {
          const exists = (await db.listCollections({ name: colName }).toArray()).length > 0;
          if (!exists) await db.createCollection(colName);
          affected += exists ? 0 : 1;
          done.push(exists ? `collection ${colName} already exists` : `collection ${colName} created`);
        } else if (op.dropCollection) {
          await collection.drop().catch(() => {});
          done.push(`collection ${colName} dropped`);
        } else {
          throw new Error('Unsupported MongoDB modification command.');
        }
      }
      return { success: true, affectedRows: affected, message: done.join('; ') || 'No changes were required.' };
    } catch (err) {
      return { success: false, message: err.message || 'MongoDB modification failed' };
    }
  }
}
