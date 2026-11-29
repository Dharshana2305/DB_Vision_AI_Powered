import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);

const file = 'data/dbvision.sqlite';
if (!fs.existsSync(file)) {
  console.log('File not found:', file, '- the app is not using the new store yet.');
  process.exit(1);
}

let db;
try {
  const Database = require('better-sqlite3');
  db = new Database(file, { readonly: true });
} catch {
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(file, { readOnly: true });
}

const tables = ['users', 'projects', 'reviews', 'findings', 'recommendations', 'audit_logs', 'chat_messages'];
for (const t of tables) {
  console.log(t.padEnd(16), db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
}
console.log('\nUsers:');
console.table(db.prepare('SELECT id, email, name FROM users').all());
console.log('Projects:');
console.table(db.prepare('SELECT id, name, database_type FROM projects').all());