// Pure JavaScript Constants and Reference Objects for DB Vision

export const DATABASE_TYPES = [
  'sqlite',
  'mysql',
  'postgres',
  'postgresql',
  'mariadb',
  'sqlserver',
  'oracle',
  'mongodb',
  'redis',
  'cassandra'
];

export const FINDING_SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];

export const FINDING_CATEGORIES = [
  'security',
  'performance',
  'schemaDesign',
  'dataQuality',
  'maintainability'
];

export const SCORING_CATEGORIES = {
  security: { label: 'Security & PII', weight: 0.25 },
  performance: { label: 'Performance & Indexing', weight: 0.25 },
  schemaDesign: { label: 'Schema Design & Normalization', weight: 0.20 },
  dataQuality: { label: 'Data Quality & Integrity', weight: 0.15 },
  maintainability: { label: 'Maintainability & Naming', weight: 0.15 }
};

export const SEVERITY_COLORS = {
  CRITICAL: { bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200' },
  HIGH: { bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200' },
  MEDIUM: { bg: 'bg-yellow-50', text: 'text-yellow-700', border: 'border-yellow-200' },
  LOW: { bg: 'bg-slate-100', text: 'text-slate-700', border: 'border-slate-300' },
  INFO: { bg: 'bg-sky-50', text: 'text-sky-700', border: 'border-sky-200' }
};

export default {
  DATABASE_TYPES,
  FINDING_SEVERITIES,
  FINDING_CATEGORIES,
  SCORING_CATEGORIES,
  SEVERITY_COLORS
};
