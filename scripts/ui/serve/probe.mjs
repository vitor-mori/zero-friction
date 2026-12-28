// Whether a server answers: its port takes connections, its health URL gives a response below 500, or its log printed
// the ready text. A dev server that still compiles takes connections before its page answers, so a unit with a URL
// is up only when the URL answers.
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

// IPv4 and IPv6 loopback: dev servers listen on one or the other (Node 18+ resolves localhost to ::1 first on some systems).
export async function portOpen(port, timeoutMs = 1000) {
  if (!port) return false;
  for (const host of ['127.0.0.1', '::1']) {
    const ok = await new Promise((resolve) => {
      const s = net.connect({ host, port });
      const done = (v) => { s.destroy(); resolve(v); };
      s.setTimeout(timeoutMs, () => done(false));
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
    });
    if (ok) return true;
  }
  return false;
}

// Any HTTP answer below 500 counts (a 404 at an API's root is a running API); a local https certificate is not checked.
export function urlAnswers(url, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let mod;
    try { mod = new URL(url).protocol === 'https:' ? https : http; } catch { return resolve(false); }
    const req = mod.get(url, { timeout: timeoutMs, rejectUnauthorized: false }, (res) => { res.resume(); resolve(res.statusCode < 500); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

export function logHas(log, text) {
  try { return fs.readFileSync(log, 'utf8').includes(text); } catch { return false; }
}

// Up now: the ready text in the log (only for a process this script started), else the health URL, else the port.
export async function isUp(u, log) {
  if (u.readyText && log) return logHas(log, u.readyText);
  if (u.health) return urlAnswers(u.health);
  return portOpen(u.port);
}

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));
