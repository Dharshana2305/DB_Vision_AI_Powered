/**
 * Deterministic, schema-grounded assistant used when the local Ollama daemon is not reachable.
 * It answers from the extracted schema, health score and findings only - no hallucinated facts.
 */

const q = name => `"${String(name).replace(/"/g, '""')}"`;

function findMentionedTables(text, schema) {
  const lower = text.toLowerCase();
  return (schema?.tables || []).filter(t => {
    const n = t.name.toLowerCase();
    return lower.includes(n) || lower.includes(n.replace(/s$/, '')) || lower.includes(n.replace(/_/g, ' '));
  });
}

function describeTable(t) {
  const cols = (t.columns || [])
    .map(c => `\`${c.name}\` ${c.dataType}${c.isPrimaryKey ? ' (PK)' : ''}${c.isForeignKey ? ' (FK)' : ''}`)
    .join(', ');
  const fks = (t.foreignKeys || []).map(f => `\`${f.columnName}\` → \`${f.referencedTable}.${f.referencedColumn}\``).join(', ');
  return `**\`${t.name}\`** — ${t.rowCount ?? 0} rows, ${t.columns?.length || 0} columns.\n- Columns: ${cols || 'n/a'}\n- Primary key: ${(t.primaryKey || []).join(', ') || 'none'}\n- Foreign keys: ${fks || 'none'}\n- Indexes: ${(t.indexes || []).map(i => i.name).join(', ') || 'none'}`;
}

import { classifyIntent } from './intent.js';

export class RuleBasedAssistant {
  /** Instant, metadata-only answer. `intent` may be passed in to avoid classifying twice. */
  static answer({ message, schema, healthScore, findings = [], intent: given }) {
    if (!schema || !schema.tables?.length) {
      return {
        content: 'No database schema is loaded yet. Connect a database (or load a sample) from **Connect Database**, then ask again.',
        contextUsed: []
      };
    }

    const isMongo = schema.databaseType === 'mongodb';
    const unit = isMongo ? 'collection' : 'table';
    const open = findings.filter(f => !['APPLIED', 'REJECTED', 'DISMISSED', 'ACKNOWLEDGED'].includes(f.status));
    const { intent, tables: mentioned } = given || classifyIntent(message, schema);
    const lower = String(message || '').toLowerCase();

    if (intent === 'data' && mentioned.length > 0) {
      const t = mentioned[0];
      const counting = /\b(count|how many|number of)\b/.test(lower);
      if (isMongo) {
        return {
          content: counting
            ? `Here is a read-only query (JSON) that counts the documents in \`${t.name}\`. Press **Approve & Execute** to run it.`
            : `Here is a read-only query (JSON) that previews documents of \`${t.name}\`. Press **Approve & Execute** to run it.`,
          sqlGenerated: {
            query: JSON.stringify(counting ? { collection: t.name, pipeline: [{ $count: 'total_documents' }] } : { collection: t.name, filter: {}, limit: 20 }, null, 2),
            explanation: counting ? `Counts all documents in ${t.name}.` : `Returns up to 20 documents from ${t.name}.`
          },
          contextUsed: [t.name]
        };
      }
      return {
        content: counting
          ? `Here is a read-only query that counts the rows in \`${t.name}\`. Press **Approve & Execute** to run it.`
          : `Here is a read-only query that previews the first rows of \`${t.name}\`. Press **Approve & Execute** to run it.`,
        sqlGenerated: {
          query: counting ? `SELECT COUNT(*) AS total_rows FROM ${q(t.name)};` : `SELECT * FROM ${q(t.name)} LIMIT 20;`,
          explanation: counting ? `Counts all records in ${t.name}.` : `Returns up to 20 records from ${t.name}.`
        },
        contextUsed: [t.name]
      };
    }

    if (intent === 'describe' && mentioned.length > 0) {
      return { content: mentioned.slice(0, 3).map(describeTable).join('\n\n'), contextUsed: mentioned.map(t => t.name) };
    }

    if (intent === 'health') {
      const cats = healthScore?.categories
        ? Object.entries(healthScore.categories).map(([k, v]) => `- ${k}: **${v}/100**`).join('\n')
        : '';
      return {
        content: healthScore
          ? `The latest health score is **${healthScore.overall}/100** (grade ${String(healthScore.grade || '').charAt(0)}).\n\n${cats}\n\nThere are **${open.length}** open findings. Open **Findings & Flaws** to fix them.`
          : 'No review has been run yet. Click **Run Review** on the dashboard to compute a health score.',
        contextUsed: schema.tables.map(t => t.name)
      };
    }

    if (intent === 'findings') {
      if (open.length === 0) {
        return { content: 'There are no open findings. All detected issues have been fixed or reviewed. 🎉', contextUsed: [] };
      }
      const top = open.slice(0, 8).map(f => `- **${f.severity}** — ${f.title} (\`${f.databaseObject}\`)`).join('\n');
      return {
        content: `There are **${open.length}** open findings. The most important ones:\n\n${top}\n\nUse **Findings & Flaws** or the **Approval Center** to fix them.`,
        contextUsed: schema.tables.map(t => t.name)
      };
    }

    if (intent === 'relations') {
      const rels = schema.tables.flatMap(t => (t.foreignKeys || []).map(f => `- \`${t.name}.${f.columnName}\` → \`${f.referencedTable}.${f.referencedColumn}\``));
      return {
        content: rels.length
          ? `The schema defines **${rels.length}** relationships:\n\n${rels.join('\n')}\n\nSee **Interactive ERD** for the diagram.`
          : `No relationships are defined between ${unit}s. Open **Interactive ERD** to review inferred links.`,
        contextUsed: schema.tables.map(t => t.name)
      };
    }

    // overview / general fallback
    const lines = schema.tables.slice(0, 40).map(t => `- \`${t.name}\` — ${t.rowCount ?? 0} ${isMongo ? 'documents' : 'rows'}, ${t.columns?.length || 0} ${isMongo ? 'fields' : 'columns'}`).join('\n');
    const more = schema.tables.length > 40 ? `\n- …and ${schema.tables.length - 40} more` : '';
    return {
      content: `**${schema.databaseName}** (${String(schema.databaseType).toUpperCase()}) has **${schema.tables.length} ${unit}s**:\n\n${lines}${more}\n\nTry: *"describe ${schema.tables[0].name}"*, *"show the open findings"*, *"what is the health score?"* or *"count ${isMongo ? 'documents in' : 'rows in'} ${schema.tables[0].name}"*.`,
      contextUsed: schema.tables.map(t => t.name)
    };
  }
}
