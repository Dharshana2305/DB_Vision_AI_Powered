import test from 'node:test';
import assert from 'node:assert';
import { SQLiteAdapter } from '../server/adapters/SQLiteAdapter.js';
import { SampleDatabases } from '../server/adapters/SampleDatabases.js';

test('SQLiteAdapter creation and schema extraction', async () => {
  const adapter = new SQLiteAdapter();
  await adapter.connect();
  
  adapter.db.exec('CREATE TABLE test_table (id INTEGER PRIMARY KEY, name TEXT);');
  adapter.db.exec("INSERT INTO test_table (name) VALUES ('Alice');");

  const schema = await adapter.extractSchema();
  assert.ok(schema);
  assert.ok(schema.tables);
  const tbl = schema.tables.find(t => t.name === 'test_table');
  assert.ok(tbl, 'test_table should be extracted');

  await adapter.disconnect();
});

test('SampleDatabases provides valid demo database schemas', () => {
  const samples = SampleDatabases.list();
  assert.ok(Array.isArray(samples));
  assert.ok(samples.length > 0);

  const sample = SampleDatabases.get(samples[0].id);
  assert.ok(sample);
  assert.ok(sample.name);
  assert.ok(sample.schemaSql);
});
