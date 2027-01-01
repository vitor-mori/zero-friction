// The JavaScript commands older templates held as every project's default (Prettier, ESLint, tsc, Vitest, npm test),
// now in templates/commands-js.json so a Go, Python or Java project never inherits `npx prettier --write`.
// Setup writes a project's commands in full; this fills the command keys an older JavaScript project file left out
// because they equalled the old template, so those projects keep their hooks after the template went empty.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const JS_COMMANDS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', 'commands-js.json');
export const jsCommands = () => JSON.parse(fs.readFileSync(JS_COMMANDS_FILE, 'utf8'));
export const isJsProject = (root) => fs.existsSync(path.join(root, 'package.json'));

// The command keys to add under a project file's `commands`: the JavaScript defaults for each key the file does not
// set, in a project with a package.json at its root; {} otherwise.
export function legacyCommandDefaults(root, ownCommands = {}) {
  if (!root || !isJsProject(root)) return {};
  return Object.fromEntries(Object.entries(jsCommands()).filter(([k]) => !Object.prototype.hasOwnProperty.call(ownCommands || {}, k)));
}
