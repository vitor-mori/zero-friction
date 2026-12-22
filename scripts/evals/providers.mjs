// Chat providers for mcp-eval.mjs, over plain HTTP because the plugin's scripts carry no dependencies.
// Each provider keeps its own message history in its native shape (so model-specific blocks such as thinking
// signatures go back unchanged) and exposes the same four calls:
//   start({ system, tools })        tools: [{ name, description, inputSchema }] as MCP lists them
//   user(text)                      adds a user turn
//   step() -> { text, calls: [{ id, name, args }], usage: { input, output, cacheRead }, stop }
//   results([{ id, name, content, isError }])   answers the calls of the last step
// Keys come from the environment only: ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN), GEMINI_API_KEY, OPENAI_API_KEY.
import fs from 'node:fs';

async function post(url, headers, body, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}: ${json?.error?.message || text.slice(0, 300)}`);
  return json;
}

// Anthropic Messages API. Tools and system are marked for prompt caching: they repeat on every step of a run,
// so later steps read them from the cache at a tenth of the input price.
export function anthropic({ model, env = process.env, fetchImpl, maxTokens = 16000, effort } = {}) {
  const key = env.ANTHROPIC_API_KEY;
  const token = env.ANTHROPIC_AUTH_TOKEN;
  if (!key && !token) throw new Error('Set ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN) to run the anthropic provider.');
  const headers = { 'anthropic-version': '2026-10-21', ...(key ? { 'x-api-key': key } : { authorization: `Bearer ${token}` }) };
  const base = (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  let system; let tools = []; const messages = [];
  return {
    name: 'anthropic',
    start(o) {
      system = o.system ? [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }] : undefined;
      tools = o.tools.map((t, i) => ({ name: t.name, description: t.description || '', input_schema: t.inputSchema || { type: 'object' }, ...(i === o.tools.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}) }));
    },
    user(text) { messages.push({ role: 'user', content: text }); },
    async step() {
      const r = await post(`${base}/v1/messages`, headers, { model, max_tokens: maxTokens, ...(system ? { system } : {}), ...(tools.length ? { tools } : {}), ...(effort ? { output_config: { effort } } : {}), messages }, fetchImpl);
      messages.push({ role: 'assistant', content: r.content });
      const u = r.usage || {};
      return {
        text: r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'),
        calls: r.stop_reason === 'tool_use' ? r.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input })) : [],
        usage: { input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0 },
        stop: r.stop_reason,
      };
    },
    results(list) { messages.push({ role: 'user', content: list.map((x) => ({ type: 'tool_result', tool_use_id: x.id, content: x.content, ...(x.isError ? { is_error: true } : {}) })) }); },
  };
}

// Gemini generateContent. parametersJsonSchema takes the MCP tool schema as is; caching is implicit on Gemini 2.5+.
export function gemini({ model, env = process.env, fetchImpl } = {}) {
  const key = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  if (!key) throw new Error('Set GEMINI_API_KEY to run the gemini provider.');
  const base = (env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  let systemInstruction; let tools; const contents = [];
  return {
    name: 'gemini',
    start(o) {
      systemInstruction = o.system ? { parts: [{ text: o.system }] } : undefined;
      tools = o.tools.length ? [{ functionDeclarations: o.tools.map((t) => ({ name: t.name, description: t.description || '', parametersJsonSchema: t.inputSchema || { type: 'object' } })) }] : undefined;
    },
    user(text) { contents.push({ role: 'user', parts: [{ text }] }); },
    async step() {
      const r = await post(`${base}/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, { ...(systemInstruction ? { systemInstruction } : {}), ...(tools ? { tools } : {}), contents }, fetchImpl);
      const cand = r.candidates?.[0];
      const parts = cand?.content?.parts || [];
      contents.push({ role: 'model', parts });
      const u = r.usageMetadata || {};
      const calls = parts.filter((p) => p.functionCall).map((p, i) => ({ id: p.functionCall.id || `call-${contents.length}-${i}`, name: p.functionCall.name, args: p.functionCall.args || {} }));
      return { text: parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('\n'), calls, usage: { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), cacheRead: u.cachedContentTokenCount || 0 }, stop: cand?.finishReason || null };
    },
    results(list) {
      contents.push({ role: 'user', parts: list.map((x) => ({ functionResponse: { name: x.name, ...(String(x.id).startsWith('call-') ? {} : { id: x.id }), response: x.isError ? { error: x.content } : { content: x.content } } })) });
    },
  };
}

// OpenAI-compatible chat completions (OpenAI, and gateways or local servers that speak the same API via OPENAI_BASE_URL).
export function openai({ model, env = process.env, fetchImpl } = {}) {
  const key = env.OPENAI_API_KEY;
  const base = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  if (!key && !env.OPENAI_BASE_URL) throw new Error('Set OPENAI_API_KEY (or OPENAI_BASE_URL for a local server) to run the openai provider.');
  let tools; const messages = [];
  return {
    name: 'openai',
    start(o) {
      if (o.system) messages.push({ role: 'system', content: o.system });
      tools = o.tools.length ? o.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.inputSchema || { type: 'object' } } })) : undefined;
    },
    user(text) { messages.push({ role: 'user', content: text }); },
    async step() {
      const r = await post(`${base}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, { model, messages, ...(tools ? { tools } : {}) }, fetchImpl);
      const m = r.choices?.[0]?.message || {};
      messages.push(m);
      const u = r.usage || {};
      const calls = (m.tool_calls || []).map((c) => { let args = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch { args = { _unparsed: c.function.arguments }; } return { id: c.id, name: c.function.name, args }; });
      return { text: m.content || '', calls, usage: { input: u.prompt_tokens || 0, output: u.completion_tokens || 0, cacheRead: u.prompt_tokens_details?.cached_tokens || 0 }, stop: r.choices?.[0]?.finish_reason || null };
    },
    results(list) { for (const x of list) messages.push({ role: 'tool', tool_call_id: x.id, content: x.isError ? `Error: ${x.content}` : x.content }); },
  };
}

// Scripted provider for tests and dry runs: ZF_EVAL_SCRIPT points to a JSON list of steps, each
// { text?, calls?: [{ name, args }], usage? }; after the list ends it answers with plain text.
export function scripted({ env = process.env } = {}) {
  const steps = JSON.parse(fs.readFileSync(env.ZF_EVAL_SCRIPT, 'utf8'));
  let i = 0; let n = 0;
  return {
    name: 'scripted',
    start() {}, user() {}, results() {},
    async step() {
      const s = steps[i++] || { text: 'done' };
      return { text: s.text || '', calls: (s.calls || []).map((c) => ({ id: `c${n++}`, name: c.name, args: c.args || {} })), usage: { input: 100, output: 10, cacheRead: 0, ...(s.usage || {}) }, stop: s.calls?.length ? 'tool_use' : 'end_turn' };
    },
  };
}

export const PROVIDERS = { anthropic, gemini, openai, scripted };

export function makeProvider(name, opts) {
  const make = PROVIDERS[name];
  if (!make) throw new Error(`Unknown provider ${name}; use ${Object.keys(PROVIDERS).join(', ')}.`);
  return make(opts);
}
