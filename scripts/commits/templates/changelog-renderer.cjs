// Nx Release changelog renderer written by zero-friction (scripts/commits/changelog-renderer.mjs).
// It turns the change lines in a commit body (one per user-facing change, such as "- [improve] select keeps
// its value") into changelog entries of their own, each under its type's title, and renders the rest the
// way Nx does. A commit without change lines is rendered as Nx would render it.
// Settings, first found wins: renderOptions in nx.json ({ "changeLines": "- [{type}] {text}", "breakingType":
// "breaking" }), then commits.changeLines and commits.breakingType in .zero-friction/config.json.
// Plain CommonJS with no dependency besides nx, so it runs in CI without the plugin installed.
const fs = require('node:fs');
const path = require('node:path');
const DefaultChangelogRenderer = require('nx/release/changelog-renderer').default;

function projectSettings(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, '.zero-friction', 'config.json'), 'utf8')).commits || {}; } catch { return {}; }
}

function lineRegex(template) {
  const esc = String(template).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace('\\{type\\}', '(?<type>[a-z][a-z0-9-]*)')
    .replace('\\{text\\}', '(?<text>\\S.*)');
  return new RegExp(`^\\s*${esc}\\s*$`);
}

// One commit with change lines becomes one change per line; everything else stays as it was.
function expandChanges(changes, { changeLines, breakingType }) {
  if (!changeLines) return changes;
  const re = lineRegex(changeLines);
  const out = [];
  for (const change of changes || []) {
    const lines = String(change.body || '').split(/\r?\n/).map((l) => re.exec(l)).filter(Boolean);
    if (!lines.length) { out.push(change); continue; }
    for (const m of lines) {
      out.push({ ...change, type: m.groups.type, description: m.groups.text.trim(), body: '', isBreaking: m.groups.type === breakingType || (change.isBreaking && m.groups.type === change.type) });
    }
  }
  return out;
}

class ChangeLinesRenderer extends DefaultChangelogRenderer {
  constructor(config) {
    const own = projectSettings(process.cwd());
    const opts = config.changelogRenderOptions || {};
    const settings = { changeLines: opts.changeLines || own.changeLines || '- [{type}] {text}', breakingType: opts.breakingType || own.breakingType || 'breaking' };
    super({ ...config, changes: expandChanges(config.changes, settings) });
  }
}

module.exports = ChangeLinesRenderer;
module.exports.default = ChangeLinesRenderer;
module.exports.expandChanges = expandChanges;
module.exports.lineRegex = lineRegex;
