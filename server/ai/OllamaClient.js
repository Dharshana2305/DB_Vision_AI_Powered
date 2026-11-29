/**
 * Local Ollama AI client.
 * Connects directly to local Ollama API without requiring any cloud API key or external service.
 */

export class OllamaClient {
  /**
   * Checks if Ollama daemon is running locally and queries installed models.
   */
  static async checkHealth(baseUrl, { force = false } = {}) {
    const targetUrl = (baseUrl || process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/+$/, '');
    // Chat calls this on every message: reuse a fresh result instead of probing Ollama each time
    const cached = OllamaClient._health?.get(targetUrl);
    if (!force && cached && Date.now() - cached.at < (cached.value.available ? 20000 : 5000)) {
      return cached.value;
    }
    const value = await OllamaClient._probe(targetUrl);
    if (!OllamaClient._health) OllamaClient._health = new Map();
    OllamaClient._health.set(targetUrl, { at: Date.now(), value });
    return value;
  }

  static async _probe(targetUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);

      const res = await fetch(`${targetUrl}/api/tags`, {
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!res.ok) {
        return { available: false, error: `HTTP ${res.status}: ${res.statusText}` };
      }

      const data = await res.json();
      const modelNames = (data.models || []).map(m => m.name);

      return {
        available: true,
        version: 'Ollama Local Daemon',
        models: modelNames
      };
    } catch (err) {
      return {
        available: false,
        error: err.name === 'AbortError' ? 'Connection timed out (3s)' : (err.message || 'Ollama service offline or connection refused')
      };
    }
  }

  /**
   * Generates vector embeddings using local Ollama nomic-embed-text or model.
   */
  static async generateEmbedding(
    prompt,
    options = {}
  ) {
    const baseUrl = (options.baseUrl || process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/+$/, '');
    const model = options.model || process.env.OLLAMA_EMBEDDING_MODEL || 'nomic-embed-text';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const res = await fetch(`${baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt }),
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!res.ok) return null;
      const data = await res.json();
      return data.embedding || null;
    } catch {
      clearTimeout(timeout);
      return null;
    }
  }

  /**
   * Generates completion from local Ollama model.
   */
  static async generate(
    prompt,
    options = {}
  ) {
    const baseUrl = (options.baseUrl || process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/+$/, '');
    const model = options.model || process.env.OLLAMA_MODEL || 'llama3.2:3b';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    try {
      const payload = {
        model,
        prompt,
        stream: false,
        // Keep the model loaded between questions and cap the answer length for speed
        keep_alive: options.keepAlive || '30m',
        options: {
          temperature: options.temperature ?? 0.2,
          num_predict: options.maxTokens ?? 450,
          num_ctx: options.numCtx ?? 4096
        }
      };

      if (options.system) {
        payload.system = options.system;
      }

      const res = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!res.ok) {
        let detail = '';
        try { detail = (await res.json())?.error || ''; } catch { /* ignore */ }
        throw new Error(`Ollama returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
      }

      const data = await res.json();
      if (!data || typeof data.response !== 'string') {
        throw new Error('Received malformed response from Ollama API.');
      }

      return { response: data.response, model };
    } catch (err) {
      clearTimeout(timeout);
      if (err.name === 'AbortError') {
        throw new Error('Ollama took too long to respond (2 min). The model may still be loading - try again shortly.');
      }
      throw err;
    }
  }

  /**
   * Streaming completion: calls onToken(text) for every chunk so the UI can show the answer
   * while it is still being written. Resolves with the full response.
   */
  static async generateStream(prompt, options = {}, onToken = () => {}) {
    const baseUrl = (options.baseUrl || process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/+$/, '');
    const model = options.model || process.env.OLLAMA_MODEL || 'llama3.2:3b';

    const controller = new AbortController();
    if (options.signal) options.signal.addEventListener('abort', () => controller.abort());
    const timeout = setTimeout(() => controller.abort(), 180000);

    try {
      const payload = {
        model,
        prompt,
        stream: true,
        keep_alive: options.keepAlive || '30m',
        options: {
          temperature: options.temperature ?? 0.2,
          num_predict: options.maxTokens ?? 450,
          num_ctx: options.numCtx ?? 4096
        }
      };
      if (options.system) payload.system = options.system;

      const res = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      if (!res.ok) {
        let detail = '';
        try { detail = (await res.json())?.error || ''; } catch { /* ignore */ }
        throw new Error(`Ollama returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let full = '';
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          try {
            const obj = JSON.parse(line);
            if (obj.error) throw new Error(obj.error);
            if (obj.response) {
              full += obj.response;
              onToken(obj.response);
            }
          } catch (e) {
            if (e.message && !/JSON/.test(e.message)) throw e;
          }
        }
      }
      return { response: full, model };
    } catch (err) {
      if (err.name === 'AbortError') {
        if (options.signal?.aborted) return { response: '', model, aborted: true };
        throw new Error('Ollama took too long to respond. The model may still be loading - try again shortly.');
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }
}
