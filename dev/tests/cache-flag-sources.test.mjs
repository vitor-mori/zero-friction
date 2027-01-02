// checking-health's Nx cache switch check read the plugin's own Nx pack, which names every switch to say not to use
// it: 17 hits in every project connected to Nx Cloud. Only commands count, and the pack's own text is left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, PLUGIN } from './helpers.mjs';
import { flagSources } from '../../scripts/checks/cache-flags.mjs';

test('cache flag sources: the installed Nx pack and prose give no hit; a command or a setting to add does', () => {
  const root = repo({ commands: { affectedChecks: [] } });
  write(root, 'nx.json', JSON.stringify({ nxCloudId: 'abc' }) + '\n');
  const pack = path.join(PLUGIN, 'stacks', 'working-in-nx');
  const skill = '.claude/skills/working-in-nx';
  for (const rel of ['SKILL.md', 'references/caching.md']) write(root, `${skill}/${rel}`, fs.readFileSync(path.join(pack, rel), 'utf8'));
  write(root, `${skill}/.zero-friction-pack.json`, JSON.stringify({ pack: 'working-in-nx', hash: 'x', format: 2 }));
  assert.deepEqual(flagSources(root), [], 'the plugin wrote those lines');

  write(root, 'AGENTS.md', [
    '# Agents',
    '- NX_NO_CLOUD turns the remote cache off.',
    '- The switches `NX_NO_CLOUD=true` and `--skip-nx-cache` are for a measured cold run only.',
    '- CI runs with `NX_NO_CLOUD=true` and a local cache.',
    '- Run the tests with `NX_NO_CLOUD=true pnpm exec nx run-many -t test`.',
    '- For a quick check add `--skip-nx-cache`.',
    '```sh',
    'npx nx affected -t lint --skip-nx-cache',
    '```',
    '',
  ].join('\n'));
  assert.deepEqual(flagSources(root).map((h) => `${h.line} ${h.flag}`), ['5 NX_NO_CLOUD=true', '6 --skip-nx-cache', '8 --skip-nx-cache']);

  // A line the project added inside the installed skill is its own, and counts.
  fs.appendFileSync(path.join(root, skill, 'SKILL.md'), '\n- Here, run `NX_DAEMON=false nx show projects` on the build agents.\n');
  assert.ok(flagSources(root).some((h) => h.file === `${skill}/SKILL.md` && h.flag === 'NX_DAEMON=false'));
});
