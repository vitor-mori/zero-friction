// A small line-based reading of YAML, enough for the keys CI files are checked for (triggers, concurrency, pipelines):
// mapping keys with their indentation, nested by it. Comments, blank lines and the contents of block scalars
// (`run: |`) are skipped, list items (`- key: v`) open a node of their own, and flow values (`[a, b]`, `{ a: b }`) stay
// as text in `value`. No dependency: the plugin ships none.
export function yamlTree(text) {
  const root = { key: '', value: '', indent: -1, children: [], line: 0 };
  const stack = [root];
  let scalar = null;
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    if (!raw.trim() || /^\s*#/.test(raw) || /^(---|\.\.\.)\s*$/.test(raw)) return;
    const indent = raw.length - raw.trimStart().length;
    if (scalar !== null && indent > scalar) return;
    scalar = null;
    let body = raw.trim();
    let itemIndent = indent;
    if (body.startsWith('- ')) { itemIndent = indent; body = body.slice(2).trimStart(); }
    const m = /^("[^"]*"|'[^']*'|[^\s:#][^:#]*?)\s*:(?:\s+(.*?))?\s*(?:\s#.*)?$/.exec(body);
    const key = m ? m[1].replace(/^["']|["']$/g, '') : null;
    const value = m ? String(m[2] || '').replace(/\s+#.*$/, '') : body;
    const depth = raw.trimStart().startsWith('- ') ? itemIndent + 1 : indent;
    while (stack.length > 1 && stack.at(-1).indent >= depth) stack.pop();
    const node = { key, value, indent: depth, children: [], line: i + 1 };
    stack.at(-1).children.push(node);
    stack.push(node);
    if (/^[|>][-+0-9]*$/.test(value)) scalar = indent;
  });
  return root;
}

export const child = (node, key) => (node?.children || []).find((c) => c.key === key) || null;
