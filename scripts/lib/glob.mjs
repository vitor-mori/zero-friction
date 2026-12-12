// Minimal glob matcher: **, *, ?, {a,b}. Paths use forward slashes.
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end === -1) { re += '\\{'; continue; }
      re += '(?:' + glob.slice(i + 1, end).split(',').map(escape).join('|') + ')';
      i = end;
    } else re += escape(c);
  }
  return new RegExp('^' + re + '$');
}
function escape(s) { return s.replace(/[.+^$()|[\]\\]/g, '\\$&'); }
export function matches(glob, file) {
  const f = file.replace(/\\/g, '/');
  const rx = globToRegExp(glob);
  // A glob without a slash matches the base name anywhere, like .gitignore.
  return rx.test(f) || (!glob.includes('/') && rx.test(f.split('/').pop()));
}
