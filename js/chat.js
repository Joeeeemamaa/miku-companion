// =====================================================================
//  BRAIN — talks to any OpenAI-compatible chat API (streaming)
//  Works with: Ollama (local, free), LM Studio (local), OpenAI, OpenRouter,
//  Groq, etc. The model is asked to tag each sentence with an emotion so
//  the emotion map can act it out. If it forgets, the word detector
//  fills in.
// =====================================================================
import { buildSystemPrompt } from './persona.js';

export const PROVIDERS = {
  ollama:   { label: 'Ollama (local)',    baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b', needsKey: false },
  lmstudio: { label: 'LM Studio (local)', baseUrl: 'http://localhost:1234/v1',  model: 'local-model', needsKey: false },
  claude:   { label: 'Claude (bridge, uses your Claude Code login)', baseUrl: 'http://localhost:8787/v1', model: 'sonnet', needsKey: false },
  openai:   { label: 'OpenAI',           baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', needsKey: true },
  openrouter: { label: 'OpenRouter',      baseUrl: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.1-8b-instruct', needsKey: true },
  custom:   { label: 'Custom proxy (any OpenAI-compatible URL, e.g. VoidAI)', baseUrl: '', model: '', needsKey: true },
};

/** accepts a base URL or a full endpoint pasted from a proxy's docs (".../v1/chat/completions") */
export const normalizeBase = (u) => (u || '').trim().replace(/\/+$/, '').replace(/\/(?:chat\/completions|completions|models)$/, '');

export class Brain {
  constructor(getSettings, getContext) {
    this.getSettings = getSettings;
    this.getContext = getContext;   // { outfit, memory } for the system prompt
    this.abort = null;
  }

  _request(body, signal) {
    const s = this.getSettings();
    const base = normalizeBase(s.baseUrl);
    if (!base) throw new Error('No API URL set — open Settings.');
    const headers = { 'Content-Type': 'application/json' };
    if (s.apiKey) headers.Authorization = `Bearer ${s.apiKey}`;
    return fetch(`${base}/chat/completions`, { method: 'POST', headers, signal, body: JSON.stringify({ model: s.model, ...body }) });
  }

  /** one-shot (non-streaming) completion, used for the in-character judge */
  async complete(messages, { temperature = 0.2, max_tokens = 500 } = {}) {
    const res = await this._request({ messages, stream: false, temperature, max_tokens });
    if (!res.ok) throw new Error(`API ${res.status}`);
    const j = await res.json();
    return j.choices?.[0]?.message?.content || '';
  }

  /** exactly what the model receives: the system prompt built for this moment + the chat */
  messages(history, { note = '', nudge = '' } = {}) {
    const s = this.getSettings();
    const recent = history.slice(-20).map((m) => m.content);
    const out = [{ role: 'system', content: buildSystemPrompt(s.character, note, { ...(this.getContext?.() || {}), recent }) }, ...history];
    if (nudge) out.push({ role: 'user', content: nudge });
    return out;
  }

  /** the optional sampler settings: only sent when they differ from the API default */
  sampling() {
    const s = this.getSettings();
    const o = { temperature: s.temperature ?? 0.8 };
    if (s.topP != null && s.topP < 1) o.top_p = s.topP;
    if (s.frequencyPenalty) o.frequency_penalty = s.frequencyPenalty;
    if (s.presencePenalty) o.presence_penalty = s.presencePenalty;
    return o;
  }

  /** async generator yielding text deltas; `note` is appended to the system prompt as a correction, `nudge` is an extra last user turn (used to continue a cut-off reply) */
  async *stream(history, { note = '', nudge = '' } = {}) {
    const s = this.getSettings();
    this.abort?.abort();
    this.abort = new AbortController();
    const messages = this.messages(history, { note, nudge });
    const res = await this._request({ messages, stream: true, ...this.sampling(), max_tokens: s.maxTokens || 500 }, this.abort.signal);
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 200); } catch {}
      throw new Error(`API ${res.status}: ${detail}`);
    }
    const ctype = res.headers.get('content-type') || '';
    if (!ctype.includes('event-stream')) {           // some servers ignore stream:true
      const j = await res.json();
      yield j.choices?.[0]?.message?.content || '';
      return;
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        try {
          const j = JSON.parse(data);
          const d = j.choices?.[0]?.delta?.content;
          if (d) yield d;
        } catch { /* partial line */ }
      }
    }
  }

  cancel() { this.abort?.abort(); }
}
