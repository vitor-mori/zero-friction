// Findings from real sessions on 2027-01-01: a sed on a scratch file after `cd` into the scratch folder was turned
// away, and the reviewer could not reproduce a finding in a temp copy (git commit, a plugin script) at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, PLUGIN } from './helpers.mjs';
import { inPlaceTargets, segmentFolders } from '../../hooks/write-guard/edit-shell.mjs';
import { scratchPlace } from '../../hooks/write-guard/scratch-work.mjs';

const guard = (root, command, { agent, cwd = root } = {}) => run('hooks/write-guard.mjs', {
  input: { cwd, session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...(agent ? { agent_type: `zero-friction:${agent}` } : {}) },
  env: { CLAUDE_PROJECT_DIR: root },
}).json?.hookSpecificOutput?.permissionDecision || 'allow';

test('edit shell: relative targets after `cd /literal/absolute &&` resolve there; any cd the guard cannot follow keeps them unknown', () => {
  assert.deepEqual(inPlaceTargets('cd /tmp/x/scratchpad && sed -i "s#a#b#" check.cjs', '/r'), { files: ['/tmp/x/scratchpad/check.cjs'], unknown: false });
  assert.deepEqual(inPlaceTargets('cd /a && cd /b && sed -i s/a/b/ f', '/r').files, ['/b/f']);
  assert.deepEqual(inPlaceTargets('cd /a && git log 2>&1 | sed -i s/a/b/ f', '/r').files, ['/a/f'], 'a pipe runs in the same folder');
  for (const c of ['cd src && sed -i s/a/b/ f', 'cd /tmp/x; sed -i s/a/b/ f', 'cd /tmp/x || sed -i s/a/b/ f', 'cd /tmp/x && y || sed -i s/a/b/ f',
    'x || cd /tmp/b && sed -i s/a/b/ f', '(cd /tmp/x && sed -i s/a/b/ f)', 'cd /tmp/x && a & sed -i s/a/b/ f', 'cd $D && sed -i s/a/b/ f',
    'cd "~" && sed -i s/a/b/ f', 'cd - && sed -i s/a/b/ f', 'if true; then cd /x; fi; sed -i s/a/b/ f']) {
    assert.equal(inPlaceTargets(c, '/r').unknown, true, c);
  }
  assert.equal(segmentFolders('cd /tmp/q && ls; ls', '/r')[2].dir, null, 'after ; the cd may have failed');
});

test('edit shell: sed -i after cd into a scratch folder goes through; after cd into the checkout it is still turned away', () => {
  const root = repo({ commands: { lintFile: { '**/*': 'true {file}' } } });
  const scratch = path.join(tmp('zf-scratch-'), 'scratchpad');
  fs.mkdirSync(scratch);
  fs.writeFileSync(path.join(scratch, 'check.cjs'), 'a\n');
  write(root, 'src/a.js', 'a\n');
  assert.equal(guard(root, `cd ${scratch} && sed -i "s#a#b#" check.cjs`), 'allow');
  assert.equal(guard(root, `cd ${root} && sed -i "s#a#b#" src/a.js`), 'deny');
  assert.equal(guard(root, `cd ${scratch} && sed -i "s#a#b#" check.cjs ${path.join(root, 'src/a.js')}`), 'deny', 'one target in the checkout');
  assert.equal(guard(root, `cd ${scratch}; sed -i "s#a#b#" check.cjs`), 'deny', 'the cd may have failed');
});

test('read-only agent: scratchPlace is the system temp or a tmp/scratch folder, never a checkout or the plugin', () => {
  const root = repo();
  const t = tmp('zf-scratch-');
  assert.equal(scratchPlace(t, { checkouts: [root] }), true);
  assert.equal(scratchPlace(path.join(root, 'tmp', 'x'), { checkouts: [root] }), false, 'a tmp folder inside a checkout');
  assert.equal(scratchPlace(root, { checkouts: [root] }), false);
  assert.equal(scratchPlace('/home/someone/project/src', { checkouts: [root], temps: [] }), false);
  assert.equal(scratchPlace('/home/someone/scratch/x', { checkouts: [root], temps: [] }), true);
  assert.equal(scratchPlace(path.join(PLUGIN, 'x'), { checkouts: [root], exempt: [PLUGIN], temps: [path.dirname(PLUGIN)] }), false);
});

test('read-only agent: writes in a temp copy go through (git init, commit, a plugin script); anything touching a checkout is still refused', () => {
  const root = repo({ commands: {} });
  write(root, 'src/a.js', 'a\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'src');
  const t = tmp('zf-repro-');
  const copy = path.join(t, 'copy');
  const r = (command, cwd) => guard(root, command, { agent: 'reviewer', cwd });
  const commit = path.join(PLUGIN, 'scripts', 'commits', 'commit.mjs');
  // Allowed: everything in the temp copy.
  assert.equal(r(`cd ${t} && git clone -q ${root} copy && cd ${copy} && git commit -q --allow-empty -m "fix: x"`), 'allow');
  assert.equal(r(`cd ${t} && mkdir w && cp ${path.join(root, 'src/a.js')} w/a.js && sed -i s/a/b/ w/a.js`), 'allow', 'cp from the checkout only reads it');
  assert.equal(r(`cd ${t} && node "${commit}" --file msg.txt --dry-run`), 'allow', 'a plugin script that acts on the folder it runs in');
  assert.equal(r(`git diff > ${path.join(t, 'd.patch')}`), 'allow', 'a read in the checkout sent to a temp file');
  assert.equal(r(`cat > ${path.join(t, 'x.mjs')} <<'EOF'\nconsole.log(1)\nEOF`), 'allow', 'a heredoc written to a temp file');
  assert.equal(r('git commit -q --allow-empty -m x', t), 'allow', 'the agent already in the temp folder');
  // Refused: the checkout, paths the guard cannot follow, outward commands, plugin scripts that reach elsewhere.
  assert.equal(r('git commit -q --allow-empty -m x'), 'deny', 'in the checkout');
  assert.equal(r(`cd ${root} && git commit -q --allow-empty -m x`), 'deny');
  assert.equal(r(`cd ${t} && git -C ${root} commit -q --allow-empty -m x`), 'deny', 'git -C into the checkout');
  assert.equal(r(`cd ${t} && cp w/a.js ${path.join(root, 'src/a.js')}`), 'deny', 'cp into the checkout');
  assert.equal(r(`cd ${t} && rm -rf ../../${path.relative('/', root)}`), 'deny', 'a relative path out of the temp into the checkout');
  assert.equal(r(`cd ${t}; git commit -q --allow-empty -m x`), 'deny', 'the cd may have failed');
  assert.equal(r(`cd $TMPDIR && git commit -q --allow-empty -m x`), 'deny', 'a variable');
  assert.equal(r(`cd ${copy} && git push`), 'deny', 'a push reaches the remote');
  assert.equal(r(`cd ${t} && node ${path.join(PLUGIN, 'scripts', 'delivery', 'push.mjs')}`), 'deny', 'a plugin script that pushes');
  assert.equal(r(`cd ${t} && node ${path.join(PLUGIN, 'scripts', 'config', 'config.mjs')} --user set a b`), 'deny', "the user's own config");
  assert.equal(r(`cd ${t} && node -e "require('fs').writeFileSync('${path.join(root, 'src/a.js')}', 'x')"`), 'deny', 'inline code naming the checkout');
  assert.equal(r(`node - <<'EOF'\nrequire('fs').writeFileSync('src/a.js', 'x')\nEOF`), 'deny', 'code fed through a heredoc in the checkout');
  assert.equal(r(`cd ${t} && bash -c "rm -rf ${root}"`), 'deny', 'a shell -c');
  fs.writeFileSync(path.join(t, 'edit.mjs'), `require('fs').writeFileSync('${path.join(root, 'src/a.js')}', 'x')\n`);
  assert.equal(r('node edit.mjs', t), 'deny', 'a scratch script that names the checkout');
  fs.writeFileSync(path.join(t, 'ok.mjs'), "require('fs').writeFileSync('out.txt', 'x')\n");
  assert.equal(r('node ok.mjs', t), 'allow', 'a scratch script that writes only where it runs');
  assert.equal(r('git diff > d.patch'), 'deny', 'a redirection into the checkout');
});
