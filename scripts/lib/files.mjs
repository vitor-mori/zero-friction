// Small file helpers shared by the scripts.
import fs from 'node:fs';

// A JSON file's value, or `fallback` when the file is missing or is not valid JSON. For files the plugin only peeks
// at (package.json, nx.json, a tool's settings); a file the plugin owns (the config) reports bad JSON instead.
export function readJsonOr(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

// Today's date as YYYY-MM-DD (UTC), the form history rows and backlog items carry.
export const today = (now = new Date()) => now.toISOString().slice(0, 10);
