// Model servers that answer Codex (OpenAI Responses API) and Gemini CLI (Gemini API) from a script of tool calls,
// so the real CLIs run the plugin's hooks with no account and no network. Each request is kept for the checks.
import http from 'node:http';

function serve(handle) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { requests.push({ url: req.url, body }); handle(req, res, requests.length); });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, requests, close: () => server.close() })));
}

// steps: one array of output items per model turn (function_call, custom_tool_call, message); the last repeats.
export function openai(steps) {
  let n = 0;
  return serve((req, res) => {
    if (!req.url.includes('/responses')) { res.writeHead(404); return res.end(); }
    const items = steps[Math.min(n, steps.length - 1)]; n++;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const id = `resp_${n}`;
    send('response.created', { response: { id } });
    for (const item of items) send('response.output_item.done', { item });
    send('response.completed', { response: { id, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } });
    res.end();
  });
}

// steps: one array of parts per model turn ({ functionCall } or { text }); the last repeats.
export function gemini(steps) {
  let n = 0;
  const usage = { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 };
  return serve((req, res) => {
    if (req.url.includes(':countTokens')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ totalTokens: 1 })); }
    if (req.url.includes(':streamGenerateContent')) {
      const parts = steps[Math.min(n, steps.length - 1)]; n++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0 }], usageMetadata: usage })}\n\n`);
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '{"reasoning":"done","next_speaker":"user"}' }] }, finishReason: 'STOP', index: 0 }], usageMetadata: usage }));
  });
}
