import test from 'node:test';
import assert from 'node:assert';
import { SecurityScanner } from '../server/engine/SecurityScanner.js';
import { HealthScorer } from '../server/engine/HealthScorer.js';

test('SecurityScanner heuristic detection and confidence levels', () => {
  const schema = {
    tables: [
      {
        name: 'users',
        columns: [
          { name: 'id', type: 'integer', primaryKey: true },
          { name: 'password_hash', type: 'varchar(255)' },
          { name: 'credit_card_number', type: 'varchar(20)' }
        ],
        sampleRows: [
          { id: 1, password_hash: '$2b$10$abcdefghijklmnopqrstuv', credit_card_number: '4532XXXXXXXX1234' }
        ]
      }
    ]
  };

  const findings = SecurityScanner.scan(schema);

  assert.ok(Array.isArray(findings));
  const ccFinding = findings.find(f => f.column === 'credit_card_number');
  assert.ok(ccFinding, 'Should detect credit card number as sensitive heuristic');
  assert.strictEqual(typeof ccFinding.confidence, 'number');
  assert.ok(ccFinding.confidence > 0 && ccFinding.confidence <= 100);
});

test('HealthScorer calculates 5 categories and overall score (0-100)', () => {
  const mockFindings = [
    { category: 'security', severity: 'medium', impactScore: 10 },
    { category: 'performance', severity: 'low', impactScore: 5 },
    { category: 'structure', severity: 'high', impactScore: 20 }
  ];

  const scoreResult = HealthScorer.calculate(mockFindings, { tables: [1, 2, 3] });

  assert.ok(scoreResult);
  assert.strictEqual(typeof scoreResult.overall, 'number');
  assert.ok(scoreResult.overall >= 0 && scoreResult.overall <= 100);
  assert.ok(scoreResult.categories);
  assert.ok('security' in scoreResult.categories || 'Security' in scoreResult.categories);
  assert.ok('performance' in scoreResult.categories);
  assert.ok('schemaDesign' in scoreResult.categories);
  assert.ok('dataQuality' in scoreResult.categories);
  assert.ok('maintainability' in scoreResult.categories);
});
