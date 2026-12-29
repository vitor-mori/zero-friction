#!/usr/bin/env node
// What running inside WSL means for this project, for checking-health. Outside WSL it reports nothing.
//   - A repository on a Windows drive (/mnt/c/...) is read across the Windows boundary: file access is slow, file
//     watchers (dev servers, test runners in watch mode) miss changes, and line endings and permissions differ. The
//     fix is a clone inside the distro (~/dev). A finding (exit 1).
//   - The distros share one network (WSL 2 runs them in one VM), so the same port in two running distros conflicts.
//     When more than one distro runs and worktree.portShift is 0, a note: each distro that runs a project sets its own
//     worktree.portShift in its user file. Ports a project's own commands fix without {port} still conflict.
// The running distros come from `wsl.exe -l --running -q` through interop (UTF-16 output); when interop is off the
// note is left out.
// Usage: wsl-check.mjs [--json]
// Exit: 0 nothing to fix, 1 a finding.
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { portShiftOf } from '../lib/worktrees.mjs';
import { isWsl, wslDistro, windowsDrive, runningDistros } from '../lib/platform.mjs';

export function wslCheck(root, config, { env = process.env, platform = process.platform, osrelease, run } = {}) {
  const wsl = isWsl({ env, platform, osrelease });
  const res = { wsl, distro: wsl ? wslDistro(env) : '', root, drive: null, running: null, portShift: portShiftOf(config), findings: [], notes: [] };
  if (!wsl) return res;
  res.drive = windowsDrive(root);
  if (res.drive) res.findings.push({ kind: 'windows-drive', message: `the repository is on the Windows drive ${res.drive.toUpperCase()}: (${root}): file access across the Windows boundary is slow, watchers miss changes, and line endings and permissions differ`, fix: `clone it inside the distro (git clone <remote> ~/dev/<name>) and work there` });
  res.running = runningDistros(run ? { run } : {});
  if (res.running && res.running.length > 1 && res.portShift === 0) res.notes.push({ kind: 'shared-ports', message: `${res.running.length} distros are running (${res.running.join(', ')}) and they share one network, so the same port in two of them conflicts; worktree.portShift is 0 here`, fix: `give each distro that runs a project its own shift in its user file (for example 0, 100, 200): node "\${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" set worktree.portShift 100 --user. Ports a project's own commands fix without {port} still conflict` });
  return res;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  let loaded;
  try { loaded = loadConfig(flags.root || process.cwd()); } catch (e) { console.error(`error: ${e.message}`); process.exit(2); }
  const r = wslCheck(loaded.root, loaded.config);
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (!r.wsl) console.log('Not in WSL: nothing to check.');
  else console.log([`WSL distro ${r.distro || '(unnamed)'}; worktree.portShift ${r.portShift}${r.running ? `; running: ${r.running.join(', ')}` : '; running distros unknown (wsl.exe not reachable)'}`,
    ...r.findings.map((f) => `finding: ${f.message}. Fix: ${f.fix}.`), ...r.notes.map((n) => `note: ${n.message}. Fix: ${n.fix}.`)].join('\n'));
  process.exit(r.findings.length ? 1 : 0);
}
