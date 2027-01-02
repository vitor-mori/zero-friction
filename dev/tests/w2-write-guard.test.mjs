// Findings from real sessions on 2027-01-01: a sed on a scratch file after `cd` into the scratch folder was turned
// away, and the reviewer could not reproduce a finding in a temp copy (git commit, a plugin script) at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, PLUGIN } from './helpers.mjs';
import { inPlaceTargets, segmentFolders } from '../../hooks/write-guard/edit-shell.mjs';
import { scratchPlace } from '../../hooks/write-guard/scratch-work.mjs';
import { realTarget } from '../../hooks/write-guard/edit-shell.mjs';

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

// Review of the scratch allowance (2027-01-02): a copy of a worktree keeps a `.git` file that points at the real
// repository, so a commit in it moved the real branch; links, globs, inline code and git settings got around the paths.
test('read-only agent: git and scripts in a copy whose repository lives elsewhere are refused; a repository of its own in temp is not', () => {
  const root = repo({ commands: {} });
  write(root, 'src/a.js', 'a\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'src');
  const wt = path.join(tmp('zf-wt-'), 'wt');
  git(root, 'worktree', 'add', '-q', '-b', 'wt', wt);
  const t = tmp('zf-repro-');
  const r = (command, cwd) => guard(root, command, { agent: 'reviewer', cwd });
  const commit = path.join(PLUGIN, 'scripts', 'commits', 'commit.mjs');
  // The copy already made: its `.git` file points at the real repository.
  const copy = path.join(t, 'copy');
  fs.cpSync(wt, copy, { recursive: true });
  assert.equal(r(`cd ${copy} && git commit --allow-empty -m x`), 'deny', 'the reproduction: the copied .git file points at the real repository');
  assert.equal(r('git commit --allow-empty -m x', copy), 'deny', 'already in the copy');
  assert.equal(r(`cd ${t} && git -C copy commit --allow-empty -m x`), 'deny', 'git -C into the copy');
  assert.equal(r(`cd ${copy} && node "${commit}" --file msg.txt --dry-run`), 'deny', 'a plugin script runs git there');
  assert.equal(r(`cd ${copy} && npm install`), 'deny', 'an install may run git hooks there');
  fs.writeFileSync(path.join(t, 'spawn.mjs'), "require('child_process').execSync('git commit --allow-empty -m x')\n");
  assert.equal(r(`cd ${copy} && node ${path.join(t, 'spawn.mjs')}`), 'deny', 'a scratch script that runs git there');
  assert.equal(r(`node ${path.join(t, 'spawn.mjs')}`), 'deny', 'a scratch script that runs commands, from the checkout');
  assert.equal(r(`cd ${copy} && sed -i s/a/b/ src/a.js`), 'allow', 'a file tool changes only the copy');
  // Made in the same command: not there yet when the guard looks.
  assert.equal(r(`cd ${t} && cp -r ${wt} c2 && cd ${path.join(t, 'c2')} && git commit --allow-empty -m x`), 'deny', 'cp -r of a worktree, then git');
  assert.equal(r(`cd ${t} && cp -r ${root} c3 && cd ${path.join(t, 'c3')} && git commit --allow-empty -m x`), 'deny', 'cp -r of a checkout, then git');
  assert.equal(r(`cd ${t} && cp -r ${wt} c5 && cd ${path.join(t, 'c5')} && node "${commit}" --file msg.txt --dry-run`), 'deny', 'a plugin script in the copy');
  assert.equal(r(`cd ${t} && mkdir x && echo "gitdir: ${root}/.git" > x/.git && cd ${path.join(t, 'x')} && git commit --allow-empty -m x`), 'deny', 'a .git file written by hand');
  assert.equal(r(`cd ${t} && tar -xf a.tar && git commit --allow-empty -m x`), 'deny', 'an archive may hold a .git file');
  assert.equal(r(`cd ${t} && tar -xf a.tar -C ${root}`), 'deny', 'tar -C into the checkout');
  // Repositories of their own in temp still work.
  assert.equal(r(`cd ${t} && git init -q r && cd ${path.join(t, 'r')} && git -c user.name=a -c user.email=a@b commit -q --allow-empty -m x`), 'allow', 'git init in temp');
  const main = path.join(t, 'main');
  fs.cpSync(root, main, { recursive: true });
  assert.equal(r(`cd ${main} && git commit --allow-empty -m x`), 'allow', 'a copy of the main checkout carries its whole .git into temp');
  assert.equal(r(`cd ${path.join(t, 'r')} && git config user.email a@b`), 'allow', 'a setting that runs nothing');
  assert.equal(r(`cd ${path.join(t, 'r')} && git config alias.x '!rm -rf ~'`), 'deny', 'an alias runs anything');
  assert.equal(r(`cd ${path.join(t, 'r')} && git -c core.hooksPath=/x commit --allow-empty -m x`), 'deny', 'a setting that runs programs');
  assert.equal(r(`cd ${t} && GIT_DIR=${root}/.git git commit --allow-empty -m x`), 'deny', 'GIT_DIR points at the real repository');
});

test('read-only agent: links, globs, bare names and inline code in scratch work', () => {
  const root = repo({ commands: {} });
  write(root, 'src/a.js', 'a\n');
  const t = tmp('zf-repro-');
  fs.mkdirSync(path.join(t, 'w'));
  fs.writeFileSync(path.join(t, 'w', 'a.js'), 'a\n');
  const r = (command, cwd) => guard(root, command, { agent: 'reviewer', cwd });
  fs.symlinkSync(path.join(root, 'src'), path.join(t, 'l'));
  fs.symlinkSync(path.join(root, 'src', 'a.js'), path.join(t, 'bl'));
  // realTarget: parts that do not exist yet keep the links before them resolved; .. climbs from a link's target.
  assert.equal(realTarget(t, 'l/new/dir/f'), path.join(root, 'src', 'new', 'dir', 'f'));
  assert.equal(realTarget(t, 'l/../x'), path.join(root, 'x'));
  assert.equal(realTarget(t, 'w/new/f'), path.join(t, 'w', 'new', 'f'));
  assert.equal(r(`cd ${t} && ln -s ${path.join(root, 'src')} l2`), 'deny', 'ln');
  assert.equal(r(`cd ${t} && cp -l w/a.js h.js`), 'deny', 'a hard link');
  assert.equal(r(`cd ${t} && mkdir -p l/new && touch l/new/f`), 'deny', 'a new folder under a link into the checkout');
  assert.equal(r(`cd ${t} && echo x > l/../evil`), 'deny', '.. after a link');
  assert.equal(r(`cd ${t} && cp w/a.js bl`), 'deny', 'a bare name that is a link into the checkout');
  assert.equal(r(`cd ${t} && echo x | tee bl`), 'deny', 'tee on a bare name that is a link');
  assert.equal(r(`cd /tmp/* && git commit --allow-empty -m x`), 'deny', 'cd to a glob');
  assert.equal(r(`cd ${t} && touch w/*`), 'deny', 'a glob among the targets');
  assert.equal(r(`cd ${t} && cp w/a.js ${t}/{x,../../${path.relative('/', root)}/src/a.js}`), 'deny', 'a brace list that climbs out');
  assert.equal(r(`cd ${t} && find . -name a.js -delete`), 'deny', 'find actions');
  assert.equal(r(`cd ${t} && node -e "require('fs').writeFileSync('out.txt', 'x')"`), 'deny', 'inline code builds any path');
  assert.equal(r(`cd ${t} && python3 -c "open('out.txt', 'w').write('x')"`), 'deny', 'inline python');
  fs.writeFileSync(path.join(t, 'cd.mjs'), "process.chdir('/'); require('fs').writeFileSync('x', 'x')\n");
  assert.equal(r('node cd.mjs', t), 'deny', 'a script that moves');
  fs.writeFileSync(path.join(t, 'env.mjs'), "require('fs').writeFileSync(process.env.CLAUDE_PROJECT_DIR + '/src/a.js', 'x')\n");
  assert.equal(r('node env.mjs', t), 'deny', 'a script that builds a path from the environment');
  assert.equal(r(`cd ${t} && cp ${path.join(root, 'src/a.js')} ok2.mjs && node ok2.mjs`), 'deny', 'a script written earlier in the same command, not by a heredoc');
  assert.equal(r(`cat > ${t}/h.mjs <<'EOF'\nrequire('fs').writeFileSync('o.txt', 'x')\nEOF\ncd ${t} && node h.mjs`), 'allow', 'a heredoc script that writes where it runs');
  assert.equal(r(`cat > ${t}/h2.mjs <<'EOF'\nrequire('fs').writeFileSync(process.env.HOME + '/x', 'x')\nEOF\ncd ${t} && node h2.mjs`), 'deny', 'a heredoc script that builds a path from the environment');
  assert.equal(r(`cd ${t} && bash <<'EOF'\ntouch x\nEOF`), 'deny', 'a shell fed a heredoc');
  assert.equal(r(`cd ${t} && sed -i "s#a#b#" w/a.js`), 'allow', 'sed on a scratch file');
  assert.equal(r(`cd ${t} && sed -i "1e touch /x" w/a.js`), 'deny', "sed's e command runs a program");
});

test('read-only agent: git settings, tar and xargs in the checkout', () => {
  const root = repo({ commands: {} });
  write(root, 'src/a.js', 'a\n');
  const r = (command) => guard(root, command, { agent: 'reviewer' });
  assert.equal(r(`git -c alias.x='!rm -rf src' x`), 'deny', 'git -c alias');
  assert.equal(r('git -c core.pager=less log'), 'deny', 'a setting that runs a program');
  assert.equal(r('git -c color.ui=never log --oneline'), 'allow', 'a setting that runs nothing');
  assert.equal(r(`git config alias.x '!touch src/z'`), 'deny', 'git config sets');
  assert.equal(r('git config --get user.name'), 'allow', 'git config reads');
  assert.equal(r(`GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.x GIT_CONFIG_VALUE_0='!touch src/z' git x`), 'deny', 'settings through the environment');
  assert.equal(r('git grep -Orm foo'), 'deny', 'git grep -O runs a program');
  assert.equal(r('tar -xf /tmp/a.tar -C src'), 'deny', 'tar extracts');
  assert.equal(r('tar -tzf /tmp/a.tgz'), 'allow', 'tar lists');
  assert.equal(r('git ls-files | xargs rm'), 'deny', 'xargs rm, last on the line');
  assert.equal(r('unzip -l /tmp/a.zip'), 'allow', 'unzip lists');
  assert.equal(r('unzip /tmp/a.zip'), 'deny', 'unzip extracts');
});

// Second review of the read-only guard (2027-01-02): shell scripts and programs run by path were never read, several
// git commands that move refs were missing, rsync wrote unseen, and a wrapper (env, exec) hid a shell in scratch work.
test('read-only agent: shell scripts and programs run by path are read; one that writes is refused', () => {
  const root = repo({ commands: {} });
  write(root, 'bin/check.sh', 'mkdir -p out\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'bin');
  const t = tmp('zf-repro-');
  const r = (command, cwd) => guard(root, command, { agent: 'reviewer', cwd });
  const exe = (name, text) => { const p = path.join(t, name); fs.writeFileSync(p, text); fs.chmodSync(p, 0o755); return p; };
  const commits = exe('x.sh', `git -C ${root} commit --allow-empty -m x\n`);
  const run1 = exe('run', '#!/bin/sh\ngit commit --allow-empty -m x\n');
  const plain = exe('plain', 'git commit --allow-empty -m x\n');
  const envNode = exe('tool', "#!/usr/bin/env node\nrequire('child_process').execSync('git commit --allow-empty -m x')\n");
  exe('n', "require('child_process').execSync('git commit --allow-empty -m x')\n");
  exe('b', 'bash x.sh\n');
  const reads = exe('read.sh', '#!/bin/sh\n# rm -rf is only a comment\ngit log --oneline\n');
  for (const c of [`sh ${commits}`, `bash ${commits}`, `bash -x ${commits}`, `source ${commits}`, `. ${commits}`, `bash < ${commits}`, run1, plain, envNode,
    `env ${run1}`, `nohup ${run1}`, `node ${path.join(t, 'n')}`, `node -r ${path.join(t, 'n')} --version`, `bash -c "bash ${commits}"`, `cd ${t} && bash b`,
    `bash ${path.join(t, 'missing.sh')}`, `bash $SCRIPT`, `cd src && ../x.sh`, `PATH=${t}:$PATH git status`, `cat > ${t}/new.sh <<'EOF'\ngit commit -m x\nEOF\nbash ${t}/new.sh`]) {
    assert.equal(r(c), 'deny', c);
  }
  fs.copyFileSync(process.execPath, path.join(t, 'bin'));
  assert.equal(r(`${path.join(t, 'bin')} --version`), 'deny', 'a binary in a scratch folder');
  assert.equal(r(`cd ${t} && source x.sh`), 'deny', 'a sourced script that writes, in scratch work');
  assert.equal(r(`cd ${t} && env sh -c "git -C ${root} commit --allow-empty -m x"`), 'deny', 'a wrapper hid the shell from the scratch rule');
  assert.equal(r(`cd ${t} && exec bash x.sh`), 'deny');
  // Scripts that only read, and the project's own, still run.
  for (const c of [`bash ${reads}`, reads, `cd ${t} && source read.sh`, 'bash bin/check.sh', './bin/check.sh', 'PATH=$HOME/.local/bin:$PATH git status', '/usr/bin/env git status']) {
    assert.equal(r(c), 'allow', c);
  }
});

test('read-only agent: git commands that move refs or rewrite the repository are refused in the checkout; their list forms and scratch copies are not', () => {
  const root = repo({ commands: {} });
  const r = (command, cwd) => guard(root, command, { agent: 'reviewer', cwd });
  for (const c of ['git branch foo', 'git branch -f main HEAD', 'git branch -d x', 'git branch -D x', 'git branch -m a b', 'git branch -c a b', 'git branch --set-upstream-to=o/m',
    'git update-ref refs/heads/main HEAD', 'git fetch . HEAD:main', 'git fetch origin main:main', 'git fetch origin +refs/heads/*:refs/heads/*', 'git pull', 'git pull --rebase',
    'git symbolic-ref HEAD refs/heads/x', 'git read-tree HEAD', 'git notes add -m x', 'git notes --ref=r remove', 'git replace a b', 'git gc', 'git prune',
    'git send-pack /tmp/x main', 'git receive-pack .', 'git worktree add /tmp/w', 'git worktree remove w', 'git worktree move a b', 'git worktree prune',
    'git reflog expire --all', 'git reflog delete HEAD@{1}', 'git filter-branch --tree-filter x', 'git filter-repo --path x', 'git -C . branch foo', 'git --no-pager update-ref a b',
    'git update-index --assume-unchanged a', 'git remote add x /tmp/x', 'git bisect start']) {
    assert.equal(r(c), 'deny', c);
  }
  for (const c of ['git branch', 'git branch --list', 'git branch -a', 'git branch -r', 'git branch -v', 'git branch -vv', 'git branch --show-current', 'git branch --contains HEAD',
    'git branch --merged main', 'git branch --list "fix/*"', 'git fetch', 'git fetch origin', 'git fetch origin main', 'git fetch --depth 1 git@host:x.git', 'git symbolic-ref HEAD',
    'git symbolic-ref --short HEAD', 'git notes', 'git notes list', 'git notes show HEAD', 'git replace -l', 'git worktree list', 'git reflog', 'git reflog show', 'git remote -v']) {
    assert.equal(r(c), 'allow', c);
  }
  const t = tmp('zf-repro-');
  assert.equal(r(`cd ${t} && git clone -q ${root} c && cd ${path.join(t, 'c')} && git branch feature && git branch -D feature && git update-ref refs/heads/x HEAD`), 'allow', 'in a clone in temp');
  assert.equal(r(`cd ${t} && git init -q s && cd ${path.join(t, 's')} && git send-pack ${root} main`), 'deny', 'send-pack reaches another repository');
  assert.equal(r(`cd ${path.join(t, 'c')} && git receive-pack .`), 'deny');
});

test('read-only agent: rsync writes its destination (and its sources with --remove-source-files or --delete)', () => {
  const root = repo({ commands: {} });
  write(root, 'src/a.js', 'a\n');
  const t = tmp('zf-repro-');
  fs.mkdirSync(path.join(t, 'w'));
  const r = (command) => guard(root, command, { agent: 'reviewer' });
  assert.equal(r(`rsync -a ${t}/w/ src/`), 'deny', 'into the checkout');
  assert.equal(r(`cd ${t} && rsync -a w/ ${root}/src/`), 'deny', 'from temp into the checkout');
  assert.equal(r(`cd ${t} && rsync -a --remove-source-files ${root}/src/ y/`), 'deny', 'removes the checkout files it copied');
  assert.equal(r(`cd ${t} && rsync -a --delete ${root}/src/ y/`), 'deny', 'its sources count as written');
  assert.equal(r(`cd ${t} && rsync -a w/ host:/y`), 'deny', 'to another machine');
  assert.equal(r(`cd ${t} && rsync -e ssh w/ y/`), 'deny', 'through a program of its choosing');
  assert.equal(r(`cd ${t} && rsync -a --link-dest=${root} w/ y/`), 'deny', 'hard links into the checkout');
  assert.equal(r(`cd ${t} && rsync -a ${root}/src/ copy/`), 'allow', 'a copy of the checkout into temp');
  assert.equal(r(`cd ${t} && rsync -a ${root}/ c2/ && cd ${path.join(t, 'c2')} && git commit --allow-empty -m x`), 'deny', 'as after cp -r, a copy holding a .git made in the same command is not trusted for git');
});
