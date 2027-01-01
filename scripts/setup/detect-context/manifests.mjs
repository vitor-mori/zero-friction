// Reads the dependencies every ecosystem's manifests declare, so detect-context can match names without a parser per tool.
// Each result maps a dependency name (as written, lowercased for Python) to the first manifest that declares it.
import fs from 'node:fs';
import path from 'node:path';

const MAX_READ = 512 * 1024;

export function read(root, rel) {
  try {
    const p = path.join(root, rel);
    if (fs.statSync(p).size > MAX_READ) return '';
    return fs.readFileSync(p, 'utf8');
  } catch { return ''; }
}

const base = (f) => f.split('/').pop();
const add = (map, name, file) => { if (name && !map.has(name)) map.set(name, file); };

function npm(root, files) {
  const out = new Map();
  for (const f of files.filter((x) => base(x) === 'package.json')) {
    let pkg; try { pkg = JSON.parse(read(root, f)); } catch { continue; }
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const n of Object.keys(pkg[k] || {})) add(out, n, f);
  }
  return out;
}

// requirements*.txt, pyproject.toml ([project] dependencies and Poetry tables), Pipfile, setup.py: names only.
function py(root, files) {
  const out = new Map();
  const names = (text) => [...text.matchAll(/(?:^|["'\s,[])([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(?:[=<>!~^;]|["',\]]|$)/gm)].map((m) => m[1].toLowerCase().replace(/_/g, '-'));
  for (const f of files.filter((x) => /(^|\/)(requirements[^/]*\.txt|pyproject\.toml|Pipfile|setup\.py|setup\.cfg)$/.test(x))) {
    const text = read(root, f).split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    for (const n of names(text)) add(out, n, f);
  }
  return out;
}

function lines(root, files, test, rx) {
  const out = new Map();
  for (const f of files.filter(test)) for (const m of read(root, f).matchAll(rx)) add(out, m[1], f);
  return out;
}

// Build files read as text: a JVM coordinate or plugin id is matched as a substring.
function texts(root, files, test) {
  const out = [];
  for (const f of files.filter(test)) out.push({ file: f, text: read(root, f) });
  return out;
}

function compose(root, files) {
  const out = new Map();
  for (const f of files.filter((x) => /(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(x))) {
    for (const m of read(root, f).matchAll(/^\s*image:\s*["']?([^\s"'#]+)/gm)) add(out, m[1].split('/').pop().split(':')[0].toLowerCase(), f);
  }
  return out;
}

export function manifests(root, files) {
  return {
    npm: npm(root, files),
    py: py(root, files),
    go: lines(root, files, (x) => base(x) === 'go.mod', /^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]+\/[^\s]+)\s+v/gm),
    cargo: lines(root, files, (x) => base(x) === 'Cargo.toml', /^\s*([A-Za-z0-9_-]+)\s*=/gm),
    gem: lines(root, files, (x) => base(x) === 'Gemfile', /^\s*gem\s+["']([^"']+)["']/gm),
    composer: (() => { const out = new Map(); for (const f of files.filter((x) => base(x) === 'composer.json')) { try { const c = JSON.parse(read(root, f)); for (const k of ['require', 'require-dev']) for (const n of Object.keys(c[k] || {})) add(out, n, f); } catch { /* skip */ } } return out; })(),
    nuget: lines(root, files, (x) => /\.(cs|fs|vb)proj$/.test(x), /PackageReference\s+Include="([^"]+)"/g),
    pub: lines(root, files, (x) => base(x) === 'pubspec.yaml', /^\s{2}([a-z0-9_]+):/gm),
    mix: lines(root, files, (x) => base(x) === 'mix.exs', /\{:([a-z0-9_]+),/g),
    jvm: texts(root, files, (x) => /(^|\/)(pom\.xml|build\.gradle(\.kts)?|libs\.versions\.toml)$/.test(x)),
    compose: compose(root, files),
  };
}

// The first manifest that declares a name; "foo*" matches a prefix. Python names compare lowercased with "-" for "_".
export function lookup(map, name, kind) {
  const want = kind === 'py' ? name.toLowerCase().replace(/_/g, '-') : name;
  if (want.endsWith('*')) { const p = want.slice(0, -1); for (const [k, f] of map) if (k.startsWith(p)) return [k, f]; return null; }
  if (kind === 'go') { for (const [k, f] of map) if (k === want || k.startsWith(`${want}/`)) return [k, f]; return null; }
  if (kind === 'compose') { for (const [k, f] of map) if (k === want || k.startsWith(`${want}-`) || k.includes(want)) return [k, f]; return null; }
  return map.has(want) ? [want, map.get(want)] : null;
}
