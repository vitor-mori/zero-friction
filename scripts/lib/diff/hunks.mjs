// The line numbers a diff adds, read from its hunk headers (`@@ -a,b +c,d @@`): every line of the new side's range.
// Used by changed-lines.mjs, reinvented.mjs and reuse-scan.mjs, which each pick their own git diff flags and handle
// untracked and new files their own way.
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const range = (m) => ({ start: Number(m[1]), count: m[2] === undefined ? 1 : Number(m[2]) });

// The new side's range of one hunk header line, { start, count }, or null for any other line.
export function hunkRange(line) {
  const m = line.match(HUNK);
  return m ? range(m) : null;
}

// Adds the line numbers of a range to `set`.
export function addRange(set, { start, count }) {
  for (let i = 0; i < count; i++) set.add(start + i);
  return set;
}

// Every new-side line number of a one-file diff, as a Set.
export function hunkLines(diff, set = new Set()) {
  for (const m of String(diff).matchAll(new RegExp(HUNK.source, 'gm'))) addRange(set, range(m));
  return set;
}
