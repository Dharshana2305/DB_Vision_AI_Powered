import { OllamaClient } from './OllamaClient.js';
import { PIIMasker } from './PIIMasker.js';
import { VectorStore } from './VectorStore.js';
import { store } from '../db/store.js';
import { RuleBasedAssistant } from './RuleBasedAssistant.js';
import { classifyIntent, wantsQuery } from './intent.js';
import { validateReadOnlySQL } from '../utils/sqlSecurity.js';

// In-memory vector store cache per workspace/project
const vectorStoreCache = new Map();

export class AIService {
  /**
   * Retrieves or builds RAG Vector Store index for project schema.
   */
  static async getVectorStore(projectId, schema) {
    let storeInstance = vectorStoreCache.get(projectId);
    if (!storeInstance) {
      storeInstance = new VectorStore();
      const settings = store.getSettings();
      await storeInstance.buildIndex(schema, {
        baseUrl: settings.ollamaBaseUrl
      });
      vectorStoreCache.set(projectId, storeInstance);
    }
    return storeInstance;
  }

  /**
   * Generates grounded summary of database architecture using Ollama or deterministic rule engine.
   */
  static async explainDatabase(schema) {
    const settings = store.getSettings();
    const tableSummaries = schema.tables.map(t => {
      const pks = t.primaryKey.join(', ') || 'none';
      const fks = t.foreignKeys.map(f => `${f.columnName} -> ${f.referencedTable}`).join(', ') || 'none';
      const colNames = t.columns.map(c => `${c.name} (${c.dataType})`).join(', ');
      return `- Table "${t.name}" (${t.rowCount} rows): Columns: [${colNames}]; PK: [${pks}]; FKs: [${fks}]`;
    }).join('\n');

    const prompt = `Analyze this database schema and provide an executive and architectural explanation.
Database Name: ${schema.databaseName}
Type: ${schema.databaseType}
Total Tables: ${schema.tables.length}
Total Estimated Rows: ${schema.summary.totalEstimatedRows}

Tables and schema:
${tableSummaries}

Provide:
1. Executive Domain Summary
2. Core Business Entities and their purpose
3. Key workflows enabled by this model
4. Notable architectural strengths or areas of improvement.`;

    try {
      const ollamaHealth = await OllamaClient.checkHealth(settings.ollamaBaseUrl);
      if (ollamaHealth.available) {
        const res = await OllamaClient.generate(prompt, {
          baseUrl: settings.ollamaBaseUrl,
          model: settings.ollamaModel,
          system: 'You are an expert senior database architect.'
        });
        return { explanation: res.response, provider: `Ollama (${settings.ollamaModel})` };
      }
    } catch (_err) {
      // Ollama not reachable, gracefully fallback to deterministic assessment
    }

    // Deterministic Rule Engine Fallback
    const tableCount = schema.tables.length;
    const tableNames = schema.tables.map(t => t.name.toLowerCase());

    let domain = 'General Relational Information System';
    if (tableNames.some(n => n.includes('order') || n.includes('product') || n.includes('cart'))) {
      domain = 'E-Commerce & Digital Merchandising Platform';
    } else if (tableNames.some(n => n.includes('patient') || n.includes('doctor') || n.includes('appointment'))) {
      domain = 'Healthcare Clinic & Electronic Health Records System';
    } else if (tableNames.some(n => n.includes('student') || n.includes('course') || n.includes('professor'))) {
      domain = 'Academic & Educational Administration Platform';
    }

    const text = `### Domain Assessment: ${domain}
This database is structured as a **${schema.databaseType.toUpperCase()}** schema named **"${schema.databaseName}"**, consisting of **${tableCount} tables** spanning **${schema.summary.totalColumns} columns** and **${schema.summary.totalEstimatedRows} total records**.

#### Core Entity Breakdown:
${schema.tables.map(t => `- **\`${t.name}\`** (${t.rowCount} rows): Primary key \`${t.primaryKey.join(', ') || 'None'}\` with ${t.columns.length} columns and ${t.foreignKeys.length} foreign key relationships.`).join('\n')}

#### Architectural Observations:
- **Relational Constraints**: Contains ${schema.summary.totalForeignKeys} foreign keys.
- **Indexes**: ${schema.summary.totalIndexes} active secondary indexes.
*(Note: Local Ollama AI daemon was offline; generated via DB Vision Deterministic Architecture Analyzer).*`;

    return { explanation: text, provider: 'Deterministic Rule Engine' };
  }

  /**
   * Evaluates if a query is within the scope of the loaded database dataset.
   */
  static isQueryBeyondDataset(query, schema) {
    if (!schema || schema.tables.length === 0) {
      return { isBeyond: true, matchedTables: [], reason: 'No database dataset is currently connected.' };
    }

    const lower = (query || '').toLowerCase().trim();

    const generalTriviaPatterns = [
      /\b(capital of|president of|prime minister|weather in|temperature in|forecast|recipe for|how to cook|how to bake)\b/i,
      /\b(tell me a joke|write a poem|write a song|write a story|sing a song|who won the|super bowl|world cup|olympics)\b/i,
      /\b(who is the president|who is elon musk|who is donald trump|who is barack obama|who is taylor swift)\b/i,
      /\b(translate (this|to)|french translation|spanish translation|german translation)\b/i,
      /\b(horoscope|zodiac sign|astrology|quantum physics|black hole theory|general relativity)\b/i,
      /\b(crypto prices?|bitcoin price today|ethereum forecast|stock market today)\b/i
    ];

    for (const pat of generalTriviaPatterns) {
      if (pat.test(lower)) {
        return {
          isBeyond: true,
          matchedTables: [],
          reason: 'The inquiry is asking for general world trivia, entertainment, or non-database knowledge.'
        };
      }
    }

    const matchedTables = schema.tables.filter(t => {
      const tName = t.name.toLowerCase();
      return lower.includes(tName);
    }).map(t => t.name);

    return {
      isBeyond: false,
      matchedTables
    };
  }

  /** Compact schema text: mentioned tables in full, others as a short overview (keeps prompts fast). */
  static buildSchemaSummary(schema, mentioned = [], isMongo = false) {
    if (!schema) return 'No schema connected.';
    const focus = new Set(mentioned.map(t => t.name));
    const label = isMongo ? 'Collection' : 'Table';
    const lines = [];
    const ordered = [...schema.tables.filter(t => focus.has(t.name)), ...schema.tables.filter(t => !focus.has(t.name))].slice(0, 40);

    for (const t of ordered) {
      const full = focus.has(t.name);
      const cols = (t.columns || []).slice(0, full ? 40 : 10).map(c => (full ? `${c.name} (${c.dataType})` : c.name)).join(', ');
      const more = (t.columns || []).length > (full ? 40 : 10) ? ', …' : '';
      let line = `${label} ${t.name} (${t.rowCount ?? 0} ${isMongo ? 'docs' : 'rows'}): ${cols}${more}`;
      if (full && !isMongo) {
        const fks = (t.foreignKeys || []).map(f => `${f.columnName}->${f.referencedTable}.${f.referencedColumn}`).join(', ');
        line += `; PK [${(t.primaryKey || []).join(', ') || 'none'}]; FK [${fks || 'none'}]`;
      }
      lines.push(line);
    }
    if (schema.tables.length > ordered.length) lines.push(`…and ${schema.tables.length - ordered.length} more.`);
    return lines.join('\n');
  }

  /**
   * Copilot answer. Simple metadata questions are answered instantly without the model;
   * everything else goes to the local Ollama model (streamed when onToken is given).
   * Returns { content, provider, contextUsed, sqlGenerated? }.
   */
  static async chat(options, onToken, signal) {
    const { userMessage, schema, healthScore, findings = [], chatHistory = [] } = options;
    const settings = store.getSettings();
    const isMongo = schema?.databaseType === 'mongodb';

    const { intent, tables: mentioned, needsModel } = classifyIntent(userMessage, schema);

    // 1. Instant answers (no model, no waiting)
    if (!needsModel) {
      const ruled = RuleBasedAssistant.answer({ message: userMessage, schema, healthScore, findings, intent: { intent, tables: mentioned } });
      if (onToken) onToken(ruled.content);
      return { content: ruled.content, provider: 'DB Vision (instant answer)', contextUsed: ruled.contextUsed || [], ...(ruled.sqlGenerated ? { sqlGenerated: ruled.sqlGenerated } : {}) };
    }

    // Mask PII from the prompt if configured
    let safeMessage = userMessage;
    if (settings.maskPIIBeforeAI) {
      safeMessage = PIIMasker.mask(userMessage).maskedText;
    }

    const fallback = (reason) => {
      const ruled = RuleBasedAssistant.answer({ message: userMessage, schema, healthScore, findings, intent: { intent: 'overview', tables: mentioned } });
      const content = `${ruled.content}\n\n---\n*Open-ended questions need the local AI model, which is unavailable because ${reason}. Simple questions (describe a ${isMongo ? 'collection' : 'table'}, findings, health score, counts) still work instantly.*`;
      if (onToken) onToken(content);
      return { content, provider: 'DB Vision Rule Engine', contextUsed: ruled.contextUsed || [] };
    };

    let health;
    try {
      health = await OllamaClient.checkHealth(settings.ollamaBaseUrl);
    } catch (err) {
      health = { available: false, error: err.message };
    }
    if (!health.available) {
      return fallback(`local Ollama is not reachable at ${settings.ollamaBaseUrl} (start it with \`ollama serve\`)`);
    }
    const hasModel = (health.models || []).some(m => m === settings.ollamaModel || m.startsWith(settings.ollamaModel));
    if (!hasModel) {
      return fallback(`model \`${settings.ollamaModel}\` is not installed (run \`ollama pull ${settings.ollamaModel}\`)`);
    }

    const schemaSummary = AIService.buildSchemaSummary(schema, mentioned, isMongo);
    const queryWanted = wantsQuery(userMessage);

    const systemPrompt = isMongo
      ? `You are DB Vision Copilot, a senior MongoDB expert. The connected MongoDB database:
${schemaSummary}

Rules:
1. Answer the user's actual question in plain, concise language. Never write SQL.
2. Do NOT include a query unless the user asks to retrieve, count or filter data, or asks for a query.
3. If a query is needed, give exactly one read-only JSON object in a \`\`\`json block: {"collection": "<name>", "filter": {}, "sort": {}, "limit": 20} or {"collection": "<name>", "pipeline": [...]}. Use only existing collections and fields. Never use $out or $merge.
4. For performance advice, explain the index and its write-cost trade-off.
5. Be brief: at most 6 sentences unless a list is needed.`
      : `You are DB Vision Copilot, a senior database administrator. The connected database:
${schemaSummary}

Rules:
1. Answer the user's actual question in plain, concise language, grounded in the schema above.
2. Do NOT include SQL unless the user asks to retrieve, count or filter data, or asks for a query.
3. If SQL is needed, give exactly one read-only SELECT inside a \`\`\`sql block.
4. If you recommend an index, mention the read benefit and the write overhead.
5. Be brief: at most 6 sentences unless a list is needed.`;

    const historyText = chatHistory
      .slice(-5, -1)
      .map(h => `${h.role === 'user' ? 'User' : 'Assistant'}: ${String(h.content || '').slice(0, 500)}`)
      .join('\n');
    const fullPrompt = `${historyText ? historyText + '\n' : ''}User: ${safeMessage}\nAssistant:`;

    try {
      const genOptions = { baseUrl: settings.ollamaBaseUrl, model: settings.ollamaModel, system: systemPrompt, signal };
      const result = onToken
        ? await OllamaClient.generateStream(fullPrompt, genOptions, onToken)
        : await OllamaClient.generate(fullPrompt, genOptions);

      const out = {
        content: result.response.trim() || 'The model returned an empty answer. Please rephrase your question.',
        provider: `Ollama (${result.model})`,
        contextUsed: schema ? schema.tables.map(t => t.name) : []
      };

      // Only offer a runnable query when the user actually asked for data / a query
      if (queryWanted) {
        if (isMongo) {
          const jsonMatch = result.response.match(/```json\s*([\s\S]*?)```/i) || result.response.match(/```\s*(\{[\s\S]*?\})\s*```/);
          if (jsonMatch) {
            try {
              const parsed = JSON.parse(jsonMatch[1].trim());
              const known = (schema?.tables || []).some(t => t.name === parsed.collection);
              const writes = Array.isArray(parsed.pipeline) && parsed.pipeline.some(st => st && (st.$out || st.$merge));
              if (parsed.collection && known && !writes) {
                out.sqlGenerated = { query: JSON.stringify(parsed, null, 2), explanation: 'Read-only MongoDB query (JSON) suggested by the local model. Review before running.' };
              }
            } catch {
              // invalid JSON from the model: keep the text answer only
            }
          }
        } else {
          const sqlMatch = result.response.match(/```sql\s*([\s\S]*?)```/i);
          if (sqlMatch && validateReadOnlySQL(sqlMatch[1].trim()).isSafe) {
            out.sqlGenerated = { query: sqlMatch[1].trim(), explanation: 'Read-only query suggested by the local model. Review before running.' };
          }
        }
      }
      return out;
    } catch (err) {
      return fallback(`the Ollama request failed (${err.message})`);
    }
  }
}
