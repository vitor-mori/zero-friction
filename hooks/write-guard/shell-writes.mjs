// Shell commands that change files, git state or installed packages, held for every read-only agent.

// git's global options, which may stand between `git` and its subcommand (git -C . commit, git --no-pager push).
const GIT_GLOBAL = String.raw`(?:\s+(?:-[Cc]\s+\S+|--(?:git-dir|work-tree|namespace|exec-path|config-env)(?:=\S+|\s+\S+)|--no-pager|--paginate|-[pP]|--bare|--no-replace-objects|--no-optional-locks|--(?:literal|glob|noglob|icase)-pathspecs))*`;
// sed and perl in place: -i alone, clustered (-pi, -ni, -Ei) or long (--in-place).
export const SED_I = /\bsed\b[^|;&]*\s(?:-[a-zA-Z]*i|--in-place)/;
export const PERL_I = /\bperl\b[^|;&]*\s-(?![MmIdx])[a-zA-Z]*i/;
// Shell commands that change files, git state or installed packages.
const WRITE_SHELL = [
  /(^|[\s;&|(])(rm|mv|cp|rsync|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|install|patch|unlink|shred)\s/,
  /(^|[^<>2&=-])>>?\s*(?!\/dev\/null|&|nul\b)\S/,
  /\btee\b/, SED_I, PERL_I,
  new RegExp(String.raw`\bgit${GIT_GLOBAL}\s+(commit|push|checkout|switch|reset|add|rm|mv|merge|rebase|cherry-pick|revert|stash|clean|restore|tag|apply|am)\b`),
  // git commands that move refs or rewrite the repository, judged by their arguments (gitWrites below).
  { test: (c) => gitWrites(c) },
  // find that deletes, writes a list to a file, or runs a command that writes or a shell on each match.
  /\bfind\b[^|;&]*\s-(delete|fprint0?|fprintf|fls)\b/,
  /\bfind\b[^|;&]*\s-(exec|execdir|ok|okdir)\s+(?:\S*\/)?(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|unlink|shred|sed|perl|tee|git|sh|bash|zsh|node|python3?)\b/,
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add|remove|uninstall|update|ci|publish|link)\b/,
  /\bpip3?\s+install\b/, /\bgh\s+pr\s+(create|merge|close|comment|review)\b/,
  // xargs (or parallel) running a command that writes on each name it reads, the command last on the line too.
  /\b(xargs|parallel)\b[^|;&\n]*?\s(?:\S*\/)?(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|unlink|shred|sed|perl|tee|install|patch|sh|bash|zsh|tar|unzip)(\s|$)/,
  // An archive unpacked or written (tar other than listing, unzip other than listing or testing).
  { test: (c) => tarWrites(c) },
  /(^|[\s;&|(])unzip\s(?!(?:[^;&|\n]*\s)?-[a-zA-Z]*[lvtZp])/,
];
// tar changes files unless it only lists (t, --list) or prints its version or help.
function tarWrites(c) {
  for (const m of String(c).matchAll(/(?:^|[\s;&|(])(?:bsd)?tar\s+([^;&|\n]*)/g)) {
    const w = m[1].trim().split(/\s+/);
    if (w.some((x) => /^--(list|version|help)$/.test(x))) continue;
    if (/^-?[a-zA-Z]*t[a-zA-Z]*$/.test(w[0] || '') && !/[xcruA]/.test((w[0] || '').replace(/^-/, ''))) continue;
    return true;
  }
  return false;
}
// git subcommands that always write (refs, objects, the index, the work tree or another repository), and those that
// write only with some arguments. `git branch` lists, `git fetch` only updates remote-tracking refs, `git notes`,
// `git replace`, `git reflog` and `git worktree` read with their list and show forms.
const GIT_ALWAYS = /^(update-ref|pull|read-tree|gc|prune|prune-packed|repack|pack-refs|send-pack|receive-pack|filter-branch|filter-repo|update-index|checkout-index|merge-file)$/;
const GIT_SUBS = {
  worktree: /^(add|remove|move|prune|lock|unlock|repair)$/,
  reflog: /^(expire|delete)$/,
  remote: /^(add|remove|rm|rename|set-url|set-head|set-branches|prune|update)$/,
  submodule: /^(add|update|init|deinit|sync|absorbgitdirs|set-branch|set-url)$/,
  'sparse-checkout': /^(set|add|init|disable|reapply)$/,
  bisect: /^(start|good|bad|new|old|skip|reset|run|replay|terms)$/,
  maintenance: /^(run|start|stop|register|unregister)$/,
  rerere: /^(clear|forget|gc)$/,
};
// The option of git itself that takes the next word as its value.
const GIT_GLOBAL_VALUE = /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env|--super-prefix)$/;
// `git branch` options that only list (with the ones that take a value, and those that turn on list mode).
const BRANCH_LIST = /^(-[avrlqi]+|-vv|--all|--remotes|--verbose|--list|--show-current|--quiet|--ignore-case|--omit-empty|--no-color|--no-column|--no-abbrev|--(color|column|abbrev|sort|format|contains|no-contains|merged|no-merged|points-at)(=.*)?)$/;
const BRANCH_VALUE = /^--(sort|format|contains|no-contains|merged|no-merged|points-at)$/;
const FETCH_VALUE = /^(--depth|--deepen|--shallow-since|--shallow-exclude|-j|--jobs|--refmap|-o|--server-option|--negotiation-tip|--filter|--recurse-submodules-default|--submodule-prefix)$/;

// Whether one git call (the words after `git` and its own options) writes, by the rules above.
function gitCallWrites(sub, rest) {
  if (GIT_ALWAYS.test(sub)) return true;
  const args = rest.filter((w) => !w.startsWith('-'));
  if (GIT_SUBS[sub]) return GIT_SUBS[sub].test(args[0] || '');
  if (sub === 'branch') {
    let list = false; const names = [];
    for (let i = 0; i < rest.length; i++) {
      const w = rest[i];
      if (!w.startsWith('-')) { names.push(w); continue; }
      if (!BRANCH_LIST.test(w)) return true;
      if (/^(-[avrqi]*l[avrlqi]*|--list|--(contains|no-contains|merged|no-merged|points-at)(=.*)?)$/.test(w)) list = true;
      if (BRANCH_VALUE.test(w) && rest[i + 1] && !rest[i + 1].startsWith('-')) i++;
    }
    return names.length > 0 && !list;
  }
  if (sub === 'fetch') {
    const pos = [];
    for (let i = 0; i < rest.length; i++) {
      const w = rest[i];
      if (/^--upload-pack\b/.test(w)) return true;
      if (w.startsWith('-')) { if (FETCH_VALUE.test(w)) i++; continue; }
      pos.push(w);
    }
    if (rest.includes('--multiple')) return false;
    // Into this repository (`git fetch . a:b`), or a refspec naming a local ref (`main:main`, `tag v1`).
    return pos[0] === '.' || pos.slice(1).some((w) => w.includes(':') || w === 'tag');
  }
  if (sub === 'symbolic-ref') return rest.some((w) => /^(-d|--delete)$/.test(w)) || rest.filter((w, i) => !w.startsWith('-') && !/^(-m)$/.test(rest[i - 1] || '')).length >= 2;
  if (sub === 'notes') {
    const words = rest.filter((w, i) => !w.startsWith('-') && rest[i - 1] !== '--ref');
    return !['list', 'show', 'get-ref', undefined].includes(words[0]);
  }
  if (sub === 'replace') return !(rest.some((w) => /^(-l|--list)$/.test(w)) || args.length === 0);
  if (sub === 'hash-object') return rest.includes('-w');
  return false;
}

// Whether a command (quoted text already taken out) runs a git call that writes: `git` anywhere a command word may
// stand, its own options (-C dir, -c key=value, --no-pager) skipped.
export function gitWrites(cmd) {
  for (const seg of String(cmd || '').split(/;|&&|\|\||\||&|\(|\)|\{|\}|\n/)) {
    const t = seg.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < t.length; i++) {
      if (!/^git(\.exe)?$/i.test(t[i].split(/[\\/]/).pop())) continue;
      let j = i + 1;
      for (; j < t.length && t[j].startsWith('-'); j++) if (GIT_GLOBAL_VALUE.test(t[j])) j++;
      if (j < t.length && gitCallWrites(t[j], t.slice(j + 1))) return true;
    }
  }
  return false;
}

export function isWriteShell(cmd) { return WRITE_SHELL.some((rx) => rx.test(cmd || '')); }
