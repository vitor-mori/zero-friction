// A small MCP client over stdio (newline-delimited JSON-RPC), enough to list and call tools and read resources
// for an eval. One process per run, so no state leaks between runs.
import { spawn } from 'node:child_process';
import { commandFor } from '../lib/run.mjs';

const MODERN = '2026-07-28';
const LEGACY = '2025-11-25'; // the last revision with the initialize handshake
const UNSUPPORTED_VERSION = -32022;
const PROBE_MS = 10000;
const CLIENT_INFO = { name: 'zero-friction-eval', version: '1' };

export class McpClient {
  constructor({ command, args = [], cwd, env = {}, timeoutMs = 60000 }) {
    // No shell in between, so arguments with spaces or & | > reach the server as written (an npm .cmd shim on
    // Windows goes through cmd.exe with each argument quoted: run.mjs commandFor).
    const fullEnv = { ...process.env, ...env };
    const c = commandFor(command, args, { env: fullEnv });
    this.proc = spawn(c.command, c.args, { cwd, env: fullEnv, stdio: ['pipe', 'pipe', 'pipe'], ...c.options });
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
        if (p) { this.pending.delete(msg.id); clearTimeout(p.timer); msg.error ? p.reject(Object.assign(new Error(msg.error.message || 'MCP error'), { code: msg.error.code, data: msg.error.data })) : p.resolve(msg.result); }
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

  // A modern server (spec 2026-07-28 and later) reads the protocol version and client capabilities from each
  // request's _meta; a legacy one gets them once, from the initialize handshake.
  request(method, params = {}, { timeoutMs = this.timeoutMs } = {}) {
    const id = this.nextId++;
    const body = this.version ? { ...params, _meta: { ...this.meta(this.version), ...(params._meta || {}) } } : params;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(Object.assign(new Error(`MCP ${method} timed out after ${timeoutMs} ms`), { timedOut: true })); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: body }) + '\n');
    });
  }

  meta(version) {
    return { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': CLIENT_INFO };
  }

  notify(method, params = {}) { this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); }

  // The stdio probe of spec 2026-07-28 (basic/transports/stdio, backward compatibility): server/discover first,
  // with the version in _meta. A DiscoverResult, or UnsupportedProtocolVersion (-32022) that lists 2026-07-28,
  // means a modern server, which then gets the version in every request. Any other error, no answer within
  // PROBE_MS, or a server that lists only older versions means a legacy server, which gets the initialize
  // handshake. this.era says which one it was.
  async init() {
    let supported;
    try {
      const r = await this.request('server/discover', { _meta: this.meta(MODERN) }, { timeoutMs: Math.min(this.timeoutMs, PROBE_MS) });
      supported = r?.supportedVersions || [MODERN];
      if (supported.includes(MODERN)) return this.modern(r);
    } catch (e) {
      if (this.proc.exitCode !== null) throw e;
      supported = e.code === UNSUPPORTED_VERSION ? e.data?.supported || [] : null;
      if (supported?.includes(MODERN)) return this.modern({});
    }
    if (supported && !supported.some((v) => v < MODERN)) throw new Error(`MCP server supports only ${supported.join(', ') || 'no listed version'}; this client speaks ${MODERN} and the initialize handshake`);
    this.era = 'legacy';
    try {
      this.info = await this.request('initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: CLIENT_INFO });
      this.notify('notifications/initialized');
    } catch (e) { if (e.code !== -32601) throw e; this.info = {}; }
    return this.info;
  }

  modern(info) {
    this.era = 'modern'; this.version = MODERN; this.info = info || {};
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
