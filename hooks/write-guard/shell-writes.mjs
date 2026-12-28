// Shell commands that change files, git state or installed packages, held for every read-only agent.

// git's global options, which may stand between `git` and its subcommand (git -C . commit, git --no-pager push).
const GIT_GLOBAL = String.raw`(?:\s+(?:-[Cc]\s+\S+|--(?:git-dir|work-tree|namespace|exec-path|config-env)(?:=\S+|\s+\S+)|--no-pager|--paginate|-[pP]|--bare|--no-replace-objects|--no-optional-locks|--(?:literal|glob|noglob|icase)-pathspecs))*`;
// sed and perl in place: -i alone, clustered (-pi, -ni, -Ei) or long (--in-place).
export const SED_I = /\bsed\b[^|;&]*\s(?:-[a-zA-Z]*i|--in-place)/;
export const PERL_I = /\bperl\b[^|;&]*\s-(?![MmIdx])[a-zA-Z]*i/;
// Shell commands that change files, git state or installed packages.
const WRITE_SHELL = [
  /(^|[\s;&|(])(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|install|patch|unlink|shred)\s/,
  /(^|[^<>2&=-])>>?\s*(?!\/dev\/null|&|nul\b)\S/,
  /\btee\b/, SED_I, PERL_I,
  new RegExp(String.raw`\bgit${GIT_GLOBAL}\s+(commit|push|checkout|switch|reset|add|rm|mv|merge|rebase|cherry-pick|revert|stash|clean|restore|tag|branch\s+-[dDmM]|apply|am|worktree\s+(add|remove|move|prune))\b`),
  // find that deletes, writes a list to a file, or runs a command that writes or a shell on each match.
  /\bfind\b[^|;&]*\s-(delete|fprint0?|fprintf|fls)\b/,
  /\bfind\b[^|;&]*\s-(exec|execdir|ok|okdir)\s+(?:\S*\/)?(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|unlink|shred|sed|perl|tee|git|sh|bash|zsh|node|python3?)\b/,
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add|remove|uninstall|update|ci|publish|link)\b/,
  /\bpip3?\s+install\b/, /\bgh\s+pr\s+(create|merge|close|comment|review)\b/,
];
export function isWriteShell(cmd) { return WRITE_SHELL.some((rx) => rx.test(cmd || '')); }
