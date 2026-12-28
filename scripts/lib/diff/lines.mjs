// The text of the lines a diff adds or removes, without its file headers (`+++`, `---`).
import { tryGit } from '../run.mjs';

export const plusLines = (diff) => String(diff).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
export const minusLines = (diff) => String(diff).split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => l.slice(1));

const fileDiff = (root, start, file) => tryGit(['diff', '--unified=0', start || 'HEAD', '--', file], root) || '';

// Lines the change added to, or removed from, a file since `start` (HEAD when there is none: what is not committed
// yet). Untracked files have no diff: the callers read them whole.
export const linesAdded = (root, start, file) => plusLines(fileDiff(root, start, file));
export const linesRemoved = (root, start, file) => minusLines(fileDiff(root, start, file));
