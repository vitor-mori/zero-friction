// JSON with comments (tsconfig, angular.json, VS Code settings): `//` and `/* */` comments and trailing commas are
// taken out, outside strings only, before JSON.parse. A tsconfig with a block comment once read as no tsconfig at all.

// The text with comments and trailing commas outside strings removed (strings kept as they are).
export function stripJsonc(text) {
  const s = String(text ?? '');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      out += s.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++;
    } else if (c === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      i = end < 0 ? s.length : end + 2;
      out += ' ';
    } else if (c === ',') {
      // A comma followed only by whitespace and comments before a closing bracket is a trailing comma.
      let j = i + 1;
      for (;;) {
        while (j < s.length && /\s/.test(s[j])) j++;
        if (s[j] === '/' && s[j + 1] === '/') { while (j < s.length && s[j] !== '\n') j++; continue; }
        if (s[j] === '/' && s[j + 1] === '*') { const end = s.indexOf('*/', j + 2); j = end < 0 ? s.length : end + 2; continue; }
        break;
      }
      if (s[j] !== '}' && s[j] !== ']') out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export const parseJsonc = (text) => JSON.parse(stripJsonc(String(text ?? '').replace(/^\uFEFF/, '')));
