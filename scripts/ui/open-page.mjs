#!/usr/bin/env node
// Opens a page in the person's own default browser, for them to look at: a served playground, Storybook, the app.
// Only when the person asks to see it (it opens a tab on their screen). It never opens an agent browser: a page the
// agent tested in Playwright or an app's built-in browser pane is closed before this, so the person sees one window,
// theirs, and the report says which browser it opened in (the `browser` field).
//
//   open-page.mjs <url> [--dry-run] [--json]
//
// The command: browser.command from the config ({url} where the address goes), else by platform: Windows and WSL
// `rundll32.exe url.dll,FileProtocolHandler <url>` (Windows' default browser, no shell reads the address, so & and ?
// stay as they are; found by its full path, so Windows' folders need not be on PATH; from WSL a localhost address reaches the distro through WSL's localhost forwarding), macOS `open`,
// Linux `xdg-open`. Only http and https addresses.
// Exit 0 started (or a dry run); 1 the command could not start (the reason on stderr); 2 usage.
import { spawn } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { isWsl, windowsExe } from '../lib/platform.mjs';
import { splitCommand } from '../worktree/open-editor.mjs';

// { bin, args, browser }: what to run for one address, and the browser in words for the report.
export function openCommand(url, { platform = process.platform, wsl = isWsl({ platform }), command = '', exe = windowsExe } = {}) {
  if (command) {
    const words = splitCommand(command);
    const has = words.some((w) => w.includes('{url}'));
    const filled = words.map((w) => w.replaceAll('{url}', url));
    return { bin: filled[0], args: has ? filled.slice(1) : [...filled.slice(1), url], browser: `browser.command (${words[0]})` };
  }
  if (platform === 'win32' || wsl) return { bin: exe('rundll32.exe', { platform }), args: ['url.dll,FileProtocolHandler', url], browser: wsl ? "Windows' default browser (from WSL)" : "Windows' default browser" };
  if (platform === 'darwin') return { bin: 'open', args: [url], browser: "macOS's default browser" };
  return { bin: 'xdg-open', args: [url], browser: 'the default browser (xdg-open)' };
}

export const validUrl = (u) => { try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:'; } catch { return false; } };

if (isMain(import.meta.url)) {
  const { flags, _: positional } = parseArgs(process.argv.slice(2), ['dry-run', 'json']);
  const url = positional[0];
  if (!url || !validUrl(url)) { console.error('Usage: open-page.mjs <http(s) url> [--dry-run] [--json]'); process.exit(2); }
  let command = '';
  try { command = loadConfig().config?.browser?.command || ''; } catch {}
  const c = openCommand(url, { command });
  const result = { url, browser: c.browser, command: [c.bin, ...c.args].join(' ') };
  const done = (ok, error) => {
    const out = { ...result, started: ok && !flags['dry-run'], ...(error ? { error } : {}) };
    // A failure goes to stderr too, where a caller that keeps only its last line (open-pr.mjs) finds the reason.
    if (!ok) console.error(`Could not open ${url}: ${error}. Set browser.command in the config ("<browser> {url}").`);
    if (flags.json) console.log(JSON.stringify(out, null, 2));
    else if (ok) console.log(`${flags['dry-run'] ? 'Would open' : 'Opened'} ${url} in ${c.browser}.`);
    process.exit(ok ? 0 : 1);
  };
  if (flags['dry-run']) done(true);
  let child;
  try { child = spawn(c.bin, c.args, { detached: true, stdio: 'ignore' }); } catch (e) { done(false, e.message); }
  child.once('error', (e) => done(false, e.message));
  // A file the system cannot run (WSL with interop off: the .exe is still on the mount) goes to libc's shell, which
  // ends at once with an error: a start is only reported after 300 ms without one.
  child.once('exit', (code) => { if (code) done(false, `${c.bin} ended with code ${code}`); });
  child.once('spawn', () => { child.unref(); setTimeout(() => done(true), 300); });
}
