import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, git } from './helpers.mjs';
import { records } from '../../scripts/delivery/records.mjs';
import { keyTerms, pointsAt, section } from '../../scripts/delivery/records/decision-links.mjs';

const CFG = { gitHost: { baseBranch: 'main', kind: 'none', mode: 'branch-only' }, paths: { specs: 'docs/specs', decisions: 'docs/adr' }, commands: {} };

function workspace() {
  const root = repo(CFG);
  write(root, 'docs/specs/ci/pipeline/spec.md', '# Pipeline\n\nCache through `nxCloudAccessToken`.\n\n## Related\n\n- [0007-remote-cache](../../../adr/0007-remote-cache.md): remote cache\n\n## History\n');
  write(root, 'docs/specs/ui/button/spec.md', '# Button\n\n## Related\n\n- none\n');
  write(root, 'docs/specs/tools/lint/spec.md', '# Lint\n\n## Related\n\n- [0003-oxlint](../../../adr/0003-oxlint.md): oxlint\n');
  write(root, 'docs/adr/0003-oxlint.md', '# 0003. Oxlint\n\nStatus: accepted\n\n## Decision\n\nLint with `oxlint`.\n');
  write(root, '.claude/skills/working-in-nx/SKILL.md', 'Set `nxCloudAccessToken` in nx.json for the remote cache.\n');
  write(root, '.claude/skills/other/SKILL.md', 'Nothing here.\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'DEV-2');
  return root;
}

test('decision-links helpers read sections, links and key terms', () => {
  assert.equal(section('# A\n\n## Related\n\n- x\n\n## History\n', 'Related').trim(), '- x');
  assert.equal(section('# A\n', 'Related'), null);
  assert.equal(pointsAt('see [the ADR](../../../adr/0007-a.md)', 'docs/specs/ci/p/spec.md', 'docs/adr/0007-a.md'), true);
  assert.equal(pointsAt('affects ci/pipeline/spec.md', 'docs/adr/0007-a.md', 'docs/specs/ci/pipeline/spec.md', { specsDir: 'docs/specs' }), true);
  assert.deepEqual(keyTerms('# T\n\n## Context\n\n`ignored`\n\n## Decision\n\nRun without `nxCloudAccessToken`, cache in `.nx/cache`; see `ci/pipeline/spec.md`.\n'), ['nxCloudAccessToken', '.nx/cache']);
});

test('records: an ADR in the change lists the specs and skills that link or cite it, and the links owed both ways', () => {
  const root = workspace();
  write(root, 'docs/adr/0020-local-cache.md', '# 0020. Local cache\n\nStatus: accepted\n\n## Decision\n\nCI runs without Nx Cloud: no `nxCloudAccessToken`; a local cache.\n\n## Consequences\n\n- [ui/button](../specs/ui/button/spec.md): nothing changes.\n');
  write(root, 'docs/specs/tools/lint/spec.md', '# Lint\n\n## Related\n\n- [0003-oxlint](../../../adr/0003-oxlint.md): oxlint\n- [0099-gone](../../../adr/0099-gone.md): gone\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'adr');
  const r = records(root, CFG, { base: 'main' });
  const items = r.items.filter((i) => /^decision (follow-up|link)$/.test(i.kind));
  const at = (kind, file) => items.find((i) => i.kind === kind && i.file === file);
  assert.equal(at('decision follow-up', 'docs/specs/ci/pipeline/spec.md')?.status, 'check', 'cites the term');
  assert.match(at('decision follow-up', 'docs/specs/ci/pipeline/spec.md').why, /`nxCloudAccessToken`/);
  assert.equal(at('decision follow-up', '.claude/skills/working-in-nx/SKILL.md')?.status, 'check');
  assert.equal(at('decision follow-up', '.claude/skills/other/SKILL.md'), undefined);
  assert.equal(at('decision link', 'docs/specs/ui/button/spec.md')?.status, 'missing', 'the ADR names the spec, the spec does not link back');
  assert.equal(at('decision link', 'docs/adr/0003-oxlint.md')?.status, 'missing', 'a changed spec links an ADR that does not name it');
  assert.match(items.find((i) => i.file === 'docs/specs/tools/lint/spec.md' && i.kind === 'decision link').why, /0099-gone\.md, which does not exist/);
  write(root, 'docs/specs/ui/button/spec.md', '# Button\n\n## Related\n\n- [0020-local-cache](../../../adr/0020-local-cache.md)\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'link back');
  const again = records(root, CFG, { base: 'main' }).items;
  assert.equal(again.find((i) => i.kind === 'decision link' && i.file === 'docs/specs/ui/button/spec.md'), undefined);
});

test('records: no decision items when no ADR or spec with ADR links changes', () => {
  const root = workspace();
  write(root, 'src/a.ts', 'export const a = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'code');
  assert.deepEqual(records(root, CFG, { base: 'main' }).items.filter((i) => /^decision (follow-up|link)$/.test(i.kind)), []);
});

test('keyTerms keeps identifier-like terms, not plain words every spec cites', async () => {
  const { keyTerms } = await import('../../scripts/delivery/records/decision-links.mjs');
  assert.deepEqual(keyTerms('# 0016\n\n## Decision\n\nUse `@nx/oxlint` and `sharedGlobals` for `code` in `main` and `design`.\n'), ['@nx/oxlint', 'sharedGlobals']);
});
