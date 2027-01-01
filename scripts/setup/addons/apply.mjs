// Runs the planned steps (`addons.mjs apply`); setup calls it only after the briefing's yes. An install that fails
// stops the steps after it.
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { extraBinDirs } from './bins.mjs';
import { removePromptHook, portableCodegraphHooks, ignoreIndex } from './codegraph.mjs';
import { moveAtlassianServer } from './atlassian-mcp.mjs';

export function apply(root, steps, { env = process.env, home = os.homedir() } = {}) {
  const pathEnv = { ...env, PATH: [...extraBinDirs(home, env), env.PATH].join(path.delimiter) };
  const done = [];
  for (const s of steps) {
    if (s.kind === 'note') { done.push({ ...s, ok: true }); continue; }
    if (s.fn === 'ignoreIndex') { done.push({ ...s, ok: true, changed: ignoreIndex(root) }); continue; }
    if (s.fn === 'removePromptHook') { done.push({ ...s, ok: true, changed: removePromptHook(root) }); continue; }
    if (s.fn === 'portableCodegraphHooks') { const moved = portableCodegraphHooks(root, { keepPrompt: !!s.keepPrompt }); done.push({ ...s, ok: true, changed: moved.length > 0, moved }); continue; }
    if (s.fn === 'moveAtlassianServer') { const changed = moveAtlassianServer(root, s.server, { home, env }); done.push({ ...s, ok: changed, ...(changed ? { changed } : { output: `${s.server.name} not found on a v1 endpoint in its ${s.server.scope} scope file` }) }); continue; }
    const r = spawnSync(s.run, { cwd: root, shell: true, encoding: 'utf8', env: pathEnv, timeout: 600000 });
    done.push({ ...s, ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}`.trim().slice(-600) });
    if (r.status !== 0 && s.kind === 'install') break;
  }
  return done;
}
