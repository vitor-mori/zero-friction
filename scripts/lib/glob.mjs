// Minimal glob matcher: **, *, ?, {a,b}. Paths use forward slashes. Each {a,b} alternative is a glob of its own, so
// `**/{*.spec,*.test}.ts` and nested braces work.
function convert(glob) {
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
      const end = closing(glob, i);
      if (end === -1) { re += '\\{'; continue; }
      re += '(?:' + split(glob.slice(i + 1, end)).map(convert).join('|') + ')';
      i = end;
    } else re += escape(c);
  }
  return re;
}

// The } that closes the { at `start`, counting nested braces; -1 when there is none.
function closing(glob, start) {
  let depth = 0;
  for (let i = start; i < glob.length; i++) {
    if (glob[i] === '{') depth++;
    else if (glob[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

// The alternatives of a brace body, split on the commas outside nested braces.
function split(body) {
  const out = [];
  let depth = 0; let from = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '{') depth++;
    else if (body[i] === '}') depth--;
    else if (body[i] === ',' && depth === 0) { out.push(body.slice(from, i)); from = i + 1; }
  }
  out.push(body.slice(from));
  return out;
}

export function globToRegExp(glob) { return new RegExp('^' + convert(glob) + '$'); }
function escape(s) { return s.replace(/[.+^$()|[\]\\{}]/g, '\\$&'); }
export function matches(glob, file) {
  const f = file.replace(/\\/g, '/');
  const rx = globToRegExp(glob);
  // A glob without a slash matches the base name anywhere, like .gitignore.
  return rx.test(f) || (!glob.includes('/') && rx.test(f.split('/').pop()));
}
