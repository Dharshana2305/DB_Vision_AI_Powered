/**
 * Database Adapter Interface and base definitions for DB Vision AI.
 * Supported database adapters implement this contract.
 */

export class BaseDatabaseAdapter {
  constructor(type) {
    this.type = type;
  }

  getCapabilities() {
    return {
      supportsSQL: true,
      supportsNoSQL: false,
      supportsForeignKeys: true,
      supportsIndexes: true,
      supportsExplainPlan: false,
      supportsSafeModifications: false,
      supportsTransactions: false,
      supportsBenchmark: false,
      supportsDataProfiling: true,
      supportsDirectRollback: false,
      supportedConnectionTypes: ['credentials']
    };
  }

  async connect() {
    throw new Error('Method connect() not implemented');
  }

  async disconnect() {
    // default no-op
  }

  async testConnection() {
    throw new Error('Method testConnection() not implemented');
  }

  async extractSchema() {
    throw new Error('Method extractSchema() not implemented');
  }

  async profileTable(_tableName, _maxRows) {
    return {
      nullCounts: {},
      distinctCounts: {},
      sampleRows: [],
      totalRows: 0
    };
  }

  async executeQuery(_query, _options) {
    throw new Error('Method executeQuery() not implemented');
  }

  async executeModification(_sqlOrOp) {
    throw new Error('Method executeModification() not implemented');
  }
}
