// A small MCP client over stdio (newline-delimited JSON-RPC), enough to list and call tools and read resources
// for an eval. One process per run, so no state leaks between runs.
import { spawn } from 'node:child_process';

export class McpClient {
  constructor({ command, args = [], cwd, env = {}, timeoutMs = 60000 }) {
    this.proc = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    this.timeoutMs = timeoutMs;
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
    let buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        const p = msg.id !== undefined && this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); clearTimeout(p.timer); msg.error ? p.reject(Object.assign(new Error(msg.error.message || 'MCP error'), { code: msg.error.code })) : p.resolve(msg.result); }
      }
    });
    this.proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-4000); });
    this.exited = new Promise((resolve) => this.proc.on('exit', (code) => {
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(`MCP server exited (${code}): ${this.stderr.trim().slice(-500)}`)); }
      this.pending.clear();
      resolve(code);
    }));
    this.proc.on('error', (e) => { for (const p of this.pending.values()) p.reject(e); this.pending.clear(); });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MCP ${method} timed out after ${this.timeoutMs} ms`)); }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  notify(method, params = {}) { this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); }

  // Servers on a specification without the handshake answer "method not found"; the eval goes on without it.
  async init() {
    try {
      this.info = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'zero-friction-eval', version: '1' } });
      this.notify('notifications/initialized');
    } catch (e) { if (e.code !== -32601) throw e; this.info = {}; }
    return this.info;
  }

  async tools() {
    const out = []; let cursor;
    do { const r = await this.request('tools/list', cursor ? { cursor } : {}); out.push(...(r.tools || [])); cursor = r.nextCursor; } while (cursor);
    return out;
  }

  // The tool's answer as text for the model, and whether it is an error. A protocol error is a tool error too:
  // the model sees the message, as it would in a client.
  async call(name, args) {
    try {
      const r = await this.request('tools/call', { name, arguments: args || {} });
      const text = (r.content || []).map((c) => (c.type === 'text' ? c.text : c.type === 'resource' ? c.resource?.text || '' : `[${c.type}]`)).join('\n') || (r.structuredContent ? JSON.stringify(r.structuredContent) : '');
      return { content: text, isError: !!r.isError, structured: r.structuredContent };
    } catch (e) { return { content: e.message, isError: true }; }
  }

  async close() {
    try { this.proc.stdin.end(); } catch {}
    const t = setTimeout(() => this.proc.kill(), 2000);
    await this.exited; clearTimeout(t);
  }
}
