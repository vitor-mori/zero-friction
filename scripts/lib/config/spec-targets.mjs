// The specs that name a file in their `targets:` front matter.
import fs from 'node:fs';
import path from 'node:path';

// The `targets:` list in a spec's front matter (inline [a, b] or one "- glob" per line).
export function specTargets(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(String(text).replace(/\r\n/g, '\n'));
  if (!m) return [];
  const lines = m[1].split('\n');
  const i = lines.findIndex((l) => /^targets:/.test(l));
  if (i < 0) return [];
  const inline = lines[i].replace(/^targets:\s*/, '').trim();
  const strip = (x) => x.trim().replace(/^["']|["']$/g, '');
  if (inline.startsWith('[')) return inline.replace(/^\[|\]$/g, '').split(',').map(strip).filter(Boolean);
  if (inline) return [strip(inline)];
  const out = [];
  for (const l of lines.slice(i + 1)) { const x = /^\s*-\s+(.+)$/.exec(l); if (!x) break; out.push(strip(x[1])); }
  return out;
}

// Specs whose `targets` match the file, each with its subject glossary when there is one. Paths are repo-relative.
export function specsFor(root, config, relFile, matches) {
  const dir = path.join(root, config.paths?.specs || 'docs/specs');
  if (!root || !fs.existsSync(dir)) return [];
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== '_retired') walk(p); continue; }
      if (e.name !== 'spec.md') continue;
      const targets = specTargets(fs.readFileSync(p, 'utf8'));
      if (!targets.some((g) => matches(g, relFile))) continue;
      const glossary = path.join(d, 'glossary.md');
      out.push({ spec: path.relative(root, p).split(path.sep).join('/'), ...(fs.existsSync(glossary) ? { glossary: path.relative(root, glossary).split(path.sep).join('/') } : {}) });
    }
  };
  walk(dir);
  return out.sort((a, b) => a.spec.localeCompare(b.spec));
}
