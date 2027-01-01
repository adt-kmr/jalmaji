// A small open-source language model for the conversational channels (Telegram, web chat).
// Default: Ollama on this machine with Qwen3 8B (Apache-2.0). Any OpenAI-compatible server works too
// (llama.cpp server, vLLM, LM Studio, a hosted open model): set LLM_API=openai and LLM_URL.
//
// The model never decides whether water is safe. It only (1) reads what the person wrote — which place,
// which question, which language — and (2) words answers from facts Aquora computed. If it is slow or
// down, every feature still works through the rule-based path.
//
//   LLM_URL    http://127.0.0.1:11434 (Ollama)   ·  "off" disables the model
//   LLM_MODEL  qwen3:8b
//   LLM_API    ollama | openai
//   LLM_KEY    bearer token for hosted OpenAI-compatible servers (optional)

export function createLLM({ url = process.env.LLM_URL ?? 'http://127.0.0.1:11434', model,
  api, key, timeoutMs = Number(process.env.LLM_TIMEOUT_MS) || 25000, fetchImpl = globalThis.fetch, onResult = () => {} } = {}) {
  if (!url || url === 'off') return null;
  model ||= 'qwen3:8b'; api ||= 'ollama'; key ||= '';
  const base = url.replace(/\/$/, '');
  let downUntil = 0;   // after a failure, skip the model for a minute instead of making every message wait
  let warm = false;    // a cold model takes ~40 s to load onto the GPU: until it is warm, channels use the rules

  async function chat(messages, { json = false, temperature = 0.2, maxTokens = 400 } = {}) {
    if (Date.now() < downUntil) throw new Error('model unavailable');
    const headers = { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) };
    try {
      if (api === 'openai') {
        const r = await fetchImpl(`${base}/v1/chat/completions`, { method: 'POST', headers, signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(json ? { response_format: { type: 'json_object' } } : {}) }) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        warm = true; onResult('ok');
        return clean((await r.json()).choices?.[0]?.message?.content || '');
      }
      const r = await fetchImpl(`${base}/api/chat`, { method: 'POST', headers, signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ model, messages, stream: false, think: false, keep_alive: '24h', ...(json ? { format: 'json' } : {}), options: { temperature, num_predict: maxTokens } }) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      warm = true; onResult('ok');
      return clean((await r.json()).message?.content || '');
    } catch (e) { onResult('error'); downUntil = Date.now() + 60_000; throw e; }
  }
  const clean = (s) => s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

  async function json(messages, opts) {
    const out = await chat(messages, { ...opts, json: true });
    const m = out.match(/\{[\s\S]*\}/);
    return JSON.parse(m ? m[0] : out);
  }

  async function available() {
    try { const r = await fetchImpl(api === 'openai' ? `${base}/v1/models` : `${base}/api/tags`, { signal: AbortSignal.timeout(3000) }); return r.ok; } catch { return false; }
  }

  /** Load the model in the background (long timeout); call once at start. */
  async function warmUp() {
    const t = timeoutMs; timeoutMs = 180000;
    try { await chat([{ role: 'user', content: 'Reply OK' }], { maxTokens: 4 }); return true; } catch { downUntil = 0; return false; } finally { timeoutMs = t; }
  }

  return { chat, json, available, warmUp, model, api, get ready() { return warm && Date.now() >= downUntil; } };
}
