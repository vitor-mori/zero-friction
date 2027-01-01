import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, run, git } from './helpers.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';
import { detectTools, resolve, checkMessage, buildMessage, settingsOf, scopesFor, recommend, conformity } from '../../scripts/commits/commit-convention.mjs';

const NX_PROJECTS = [{ name: 'acme-ui', path: 'libs/acme-ui', type: 'library' }, { name: 'shell', path: 'apps/shell', type: 'app' }];

test('detect: commitizen (npm) with adapter, commitlint with Nx scopes, husky hook, Nx Release independent', () => {
  const root = repo({ projects: NX_PROJECTS });
  write(root, 'package.json', JSON.stringify({ devDependencies: { commitizen: '^6', 'cz-conventional-changelog': '^6', '@commitlint/cli': '^21' }, config: { commitizen: { path: './node_modules/cz-conventional-changelog' } } }));
  write(root, 'commitlint.config.js', "module.exports = { extends: ['@commitlint/config-conventional', '@commitlint/config-nx-scopes'] };\n");
  write(root, '.husky/commit-msg', 'npx --no -- commitlint --edit $1\n');
  write(root, 'nx.json', JSON.stringify({ release: { projectsRelationship: 'independent', version: { conventionalCommits: true }, changelog: { projectChangelogs: true } } }));
  const t = detectTools(root);
  const by = Object.fromEntries(t.tools.map((x) => [x.name, x]));
  assert.equal(by['commitizen-js'].adapter, 'cz-conventional-changelog');
  assert.deepEqual(by['commitizen-js'].roles, ['prompt'], 'the npm commitizen only prompts');
  assert.deepEqual(by.commitlint.extends, ['config-conventional', 'config-nx-scopes']);
  assert.ok(by['nx-release'].independent && by['nx-release'].conventional && by['nx-release'].projectChangelogs);
  assert.equal(t.hooks[0].runs, 'commitlint');
  const { config } = loadConfig(root);
  const r = resolve(root, config);
  assert.equal(r.convention, 'conventional');
  assert.equal(r.source, 'commits');
  assert.equal(r.tool, 'nx-release');
  assert.deepEqual(scopesFor(config, r), ['acme-ui', 'shell'], 'auto scopes follow config-nx-scopes');
  assert.ok(recommend(root, config, r).some((x) => /version plans/.test(x.what)), 'user-facing notes for libraries');
});

test('detect: Commitizen (Python) by its own files; .cz.json goes by the package manager', () => {
  const py = repo({});
  write(py, 'pyproject.toml', '[tool.commitizen]\nname = "cz_conventional_commits"\nupdate_changelog_on_bump = true\n');
  assert.deepEqual(detectTools(py).tools.map((t) => t.name), ['commitizen-py']);
  const js = repo({});
  write(js, '.cz.json', JSON.stringify({ path: 'cz-git' }));
  write(js, 'package.json', JSON.stringify({ devDependencies: { commitizen: '^6', 'cz-git': '^1' } }));
  assert.equal(detectTools(js).tools[0].name, 'commitizen-js');
  const bare = repo({});
  write(bare, '.cz.json', JSON.stringify({ commitizen: { name: 'cz_conventional_commits' } }));
  assert.equal(detectTools(bare).tools[0].name, 'commitizen-py');
});

test('changelog source: change files win over commits; a buffer changelog when no tool writes it', () => {
  const cs = repo({});
  write(cs, '.changeset/config.json', '{}');
  write(cs, 'cliff.toml', '');
  const a = resolve(cs, loadConfig(cs).config);
  assert.equal(a.source, 'files');
  assert.equal(a.tool, 'changesets');
  const plans = repo({});
  write(plans, 'nx.json', JSON.stringify({ release: { versionPlans: true } }));
  assert.equal(resolve(plans, loadConfig(plans).config).tool, 'nx-version-plans');
  const buf = repo({ projects: NX_PROJECTS });
  write(buf, 'libs/acme-ui/CHANGES.md', '# Changes\n\n## Unreleased\n');
  const b = resolve(buf, loadConfig(buf).config);
  assert.equal(b.source, 'buffer');
  assert.ok(b.buffers.some((x) => x.file === 'libs/acme-ui/CHANGES.md' && x.buffer));
  const set = repo({ changelog: { source: 'none' }, commits: { convention: 'conventional' } });
  const c = resolve(set, loadConfig(set).config);
  assert.equal(c.source, 'none');
  assert.equal(c.convention, 'conventional');
  assert.equal(c.why, 'set in the config');
});

test('convention from history when no tool is installed', () => {
  const root = repo({});
  for (let i = 0; i < 12; i++) { write(root, `f${i}.txt`, String(i)); git(root, 'add', '-A'); git(root, 'commit', '-qm', i < 9 ? `feat(x): change ${i}` : `change ${i}`); }
  const r = resolve(root, loadConfig(root).config);
  assert.equal(r.convention, 'conventional');
  assert.match(r.why, /of the last 13 commits/);
  assert.deepEqual(conformity(['feat: a', 'oops', 'fix(b)!: c']), { checked: 3, matching: 2, rate: 0.67 });
});

test('check: types, scopes, header length, blank line, breaking footer', () => {
  const settings = settingsOf({ commits: { maxHeader: 50 } });
  const ok = (m, o = {}) => checkMessage(m, { settings, ...o });
  assert.deepEqual(ok('fix(select): keep the value when options reload'), []);
  assert.deepEqual(ok('feat(button)!: rename kind to variant\n\nBREAKING CHANGE: kind was removed; use variant'), []);
  assert.match(ok('Fix select').join(), /type\(scope\): subject/);
  assert.match(ok('feature: x').join(), /not one of the types/);
  assert.match(ok('fix: ends with a stop.').join(), /full stop/);
  assert.match(ok('fix: ' + 'x'.repeat(60)).join(), /keep it to 50/);
  assert.match(ok('fix: a\nbody right away').join(), /blank line/);
  assert.match(ok('feat!: drop x').join(), /what breaks/);
  assert.match(ok('feat: x\n\nbreaking change: y').join(), /in capitals/);
  assert.match(ok('fix(api): x', { scopes: ['acme-ui', 'shell'] }).join(), /not a known scope/);
  assert.deepEqual(checkMessage('Anything goes here', { convention: 'none', settings }), []);
  assert.deepEqual(checkMessage('# comment only\n', { settings }), ['the message is empty']);
});

test('message: issue key placement and breaking footer', () => {
  const s = settingsOf({});
  assert.equal(buildMessage({ type: 'fix', scope: 'select', subject: 'Keep the value.', issue: 'PRT-1' }, { settings: s }), 'fix(select): Keep the value\n\nRefs: PRT-1\n');
  assert.equal(buildMessage({ type: 'feat', subject: 'x', issue: 'PRT-2' }, { settings: settingsOf({ commits: { issueKey: 'subject' } }) }), 'feat: PRT-2 x\n');
  assert.equal(buildMessage({ type: 'feat', subject: 'x', issue: 'PRT-3' }, { settings: settingsOf({ commits: { issueKey: 'scope' } }) }), 'feat(PRT-3): x\n');
  assert.equal(buildMessage({ type: 'feat', subject: 'rename kind', breaking: 'use variant' }, { settings: s }), 'feat!: rename kind\n\nBREAKING CHANGE: use variant\n');
  assert.equal(buildMessage({ subject: 'Plain', issue: 'PRT-4' }, { convention: 'none', settings: s }), 'Plain\n\nRefs: PRT-4\n');
});

test('CLI: detect, check exit codes, message, schema', () => {
  const root = repo({ commits: { convention: 'conventional', scopes: 'list', scopeList: ['button'] } });
  const d = run('commits/commit-convention.mjs', { args: ['detect', '--json'], cwd: root });
  assert.equal(d.code, 0, d.stderr);
  assert.equal(d.json.convention, 'conventional');
  assert.equal(run('commits/commit-convention.mjs', { args: ['check', 'fix(button): darker default'], cwd: root }).code, 0);
  const bad = run('commits/commit-convention.mjs', { args: ['check', 'fix(card): x'], cwd: root });
  assert.equal(bad.code, 1);
  assert.match(bad.stdout, /not a known scope/);
  const m = run('commits/commit-convention.mjs', { args: ['message', '--type', 'fix', '--scope', 'button', '--subject', 'darker default', '--issue', 'ACME-9'], cwd: root });
  assert.equal(m.stdout, 'fix(button): darker default\n\nRefs: ACME-9\n');
  assert.equal(run('config/config.mjs', { args: ['validate'], cwd: root }).code, 0);
  const wrong = repo({ commits: { types: ['Feat'] }, changelog: { source: 'magic' } });
  assert.notEqual(run('config/config.mjs', { args: ['validate'], cwd: wrong }).code, 0);
});

test('a project like acme-design: fixed scope, change lines, breaking as a type, custom Nx types, no co-author footer', () => {
  const root = repo({ commits: { convention: 'conventional', scopes: 'list', scopeList: ['acme-design'], requireScope: true, changeLines: '- [{type}] {text}', breaking: 'type', forbidFooters: ['Co-Authored-By'], landing: 'single' } });
  write(root, 'nx.json', JSON.stringify({ release: { conventionalCommits: { types: { improve: { semverBump: 'patch' }, breaking: { semverBump: 'major' } } } } }));
  const { config } = loadConfig(root);
  const r = resolve(root, config);
  assert.ok(r.settings.types.includes('improve') && r.settings.types.includes('breaking'), 'types from nx.json join the preset');
  const msg = buildMessage({ type: 'feat', scope: 'acme-design', subject: 'outline border on form fields', changes: [{ type: 'improve', text: 'select uses the shared border' }, { type: 'fix', text: 'text field keeps focus ring' }] }, { settings: r.settings });
  assert.equal(msg, 'feat(acme-design): outline border on form fields\n\n- [improve] select uses the shared border\n- [fix] text field keeps focus ring\n');
  assert.deepEqual(checkMessage(msg, { settings: r.settings, scopes: scopesFor(config, r) }), []);
  const br = buildMessage({ type: 'feat', scope: 'acme-design', subject: 'rename kind', changes: [{ type: 'breaking', text: 'kind is now variant' }], breaking: 'replace kind= with variant=' }, { settings: r.settings });
  assert.match(br, /^breaking\(acme-design\): rename kind\n/);
  assert.doesNotMatch(br, /BREAKING CHANGE|!/);
  const bad = checkMessage('feat(acme-design)!: x\n\nno list here\n\nCo-Authored-By: someone', { settings: r.settings, scopes: ['acme-design'] }).join(' | ');
  assert.match(bad, /type "breaking", not "!"/);
  assert.match(bad, /Co-Authored-By/);
  assert.match(bad, /list each change/);
  assert.match(checkMessage('feat(acme-design): x\n\n- [wat] y', { settings: r.settings, scopes: ['acme-design'] }).join(), /"wat"/);
  const m = run('commits/commit-convention.mjs', { args: ['message', '--type', 'fix', '--scope', 'acme-design', '--subject', 'keep value', '--changes', 'fix:select keeps value;improve:faster list'], cwd: root });
  assert.equal(m.code, 0, m.stderr);
  assert.match(m.stdout, /- \[fix\] select keeps value\n- \[improve\] faster list/);
  assert.equal(run('config/config.mjs', { args: ['validate'], cwd: root }).code, 0);
});

test('scopes: a fixed scope plus library names for changes specific to one library', () => {
  const config = { projects: [{ name: 'acme-ui', type: 'library' }, { name: 'acme-icons', type: 'library' }, { name: 'shell', type: 'app' }], commits: { scopes: 'list', scopeList: ['acme-design'], projectScopes: 'libraries' } };
  assert.deepEqual(scopesFor(config, { tools: [] }), ['acme-design', 'acme-ui', 'acme-icons']);
  assert.deepEqual(scopesFor({ ...config, commits: { ...config.commits, projectScopes: 'all' } }, { tools: [] }), ['acme-design', 'acme-ui', 'acme-icons', 'shell']);
  assert.deepEqual(scopesFor({ ...config, commits: { scopes: 'list', scopeList: ['acme-design'] } }, { tools: [] }), ['acme-design']);
  const s = settingsOf(config);
  assert.deepEqual(checkMessage('fix(acme-icons): arrow points the right way', { settings: s, scopes: scopesFor(config, { tools: [] }) }), []);
  assert.match(checkMessage('fix(shell): x', { settings: s, scopes: scopesFor(config, { tools: [] }) }).join(), /not a known scope/);
});
