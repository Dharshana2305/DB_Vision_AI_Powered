/**
 * Lightweight intent detection for the Copilot. It decides whether a question can be answered
 * instantly from metadata, whether it really asks for data/a query, or needs the language model.
 */

export function tablesMentioned(text, schema) {
  const lower = String(text || '').toLowerCase();
  return (schema?.tables || []).filter(t => {
    const n = t.name.toLowerCase();
    if (n.length < 3) return false;
    return lower.includes(n) || lower.includes(n.replace(/_/g, ' ')) || (n.endsWith('s') && lower.includes(n.slice(0, -1)));
  });
}

const DATA_VERBS = /\b(query|sql|json|select|find|fetch|retrieve|count|how many|number of|top \d+|first \d+|last \d+|latest|preview|sample (data|rows|records|documents)|show me (the )?(rows|records|documents|data|entries)|list (all |the )?(rows|records|documents|entries))\b/;
const CONDITIONAL = /\b(where|whose|with|having|status|between|older|newer|greater|less|more than|fewer|equal|contains|starts|ends|group|average|avg|sum|total|max|min|per|each|sorted|order by|descending|ascending|distinct|duplicate)\b|[=<>]/;

/**
 * @returns {{intent: string, tables: object[], needsModel: boolean}}
 *  intent: data | describe | health | findings | relations | overview | general
 */
export function classifyIntent(message, schema) {
  const t = String(message || '').toLowerCase().trim();
  const tables = tablesMentioned(t, schema);

  const asksData = DATA_VERBS.test(t) || (/\b(show|give me|get me|which|who|list|display)\b/.test(t) && CONDITIONAL.test(t));
  if (asksData && tables.length > 0) {
    // simple "count X" / "show X" is answered instantly; filters/aggregations need the model
    return { intent: 'data', tables, needsModel: CONDITIONAL.test(t.replace(/\b(count|how many|number of)\b/g, '')) };
  }
  if (/\b(health|score|grade|rating)\b/.test(t)) return { intent: 'health', tables, needsModel: false };
  if (/\b(findings?|issues?|flaws?|problems?|risks?|vulnerab\w*|security|critical|open items?)\b/.test(t) && !/\b(how|why|should|can|could|improve|recommend)\b/.test(t)) {
    return { intent: 'findings', tables, needsModel: false };
  }
  if (/\b(relation\w*|foreign keys?|joins?|erd|diagram|linked|references)\b/.test(t) && !/\b(how|why|should|improve)\b/.test(t)) {
    return { intent: 'relations', tables, needsModel: false };
  }
  if (tables.length > 0 && /\b(describe|columns?|fields?|structure|schema|what is|what are|what does|store|stores|contain|contains|hold|holds|tell me about|about|keys?|indexes|indices)\b/.test(t) && !/\b(how|why|should|improve|optimi[sz]e)\b/.test(t)) {
    return { intent: 'describe', tables, needsModel: false };
  }
  if (/^(hi|hello|hey|help|overview|summary|summarize|what tables|list (the )?(tables|collections)|show (the )?(tables|collections)|what('s| is) in (this|the) database)\b/.test(t)) {
    return { intent: 'overview', tables, needsModel: false };
  }
  return { intent: 'general', tables, needsModel: true };
}

/** True when the user actually wants a runnable query/code back. */
export function wantsQuery(message) {
  const t = String(message || '').toLowerCase();
  return DATA_VERBS.test(t) || (/\b(show|give me|get me|which|who|list|display)\b/.test(t) && CONDITIONAL.test(t));
}
