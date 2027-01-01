// Shared pieces of the project EDD runners (skill-evals.mjs, mcp-eval.mjs): where rounds go, what each round
// records, and the statistics that decide "better", "not worse" or "worse" against a baseline.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Rounds live outside the repository, like the plugin's own EDD: <ZF_WORK_DIR or temp>/zero-friction/evals/<project>/<kind>/<round>.
export function evalsRoot(root, kind, env = process.env) {
  const base = env.ZF_WORK_DIR ? path.resolve(env.ZF_WORK_DIR) : path.join(os.tmpdir(), 'zero-friction');
  return path.join(base, 'evals', path.basename(path.resolve(root)), kind);
}

export function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export const safeName = (s) => String(s).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');

export function newRound(dir, label, now = new Date()) {
  const name = `${stamp(now)}${label ? `-${safeName(label)}` : ''}`;
  const out = path.join(dir, name);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(dir, 'LATEST'), name + '\n');
  return out;
}

// A round by name, "latest", or a path.
export function findRound(dir, name = 'latest') {
  if (name && fs.existsSync(name) && fs.statSync(name).isDirectory()) return path.resolve(name);
  if (!name || name === 'latest') {
    const f = path.join(dir, 'LATEST');
    if (!fs.existsSync(f)) throw new Error(`No round yet under ${dir}.`);
    return path.join(dir, fs.readFileSync(f, 'utf8').trim());
  }
  const p = path.join(dir, name);
  if (!fs.existsSync(p)) throw new Error(`No round ${name} under ${dir}.`);
  return p;
}

// The commit and whether the files that matter had local changes: a round on a dirty tree measures uncommitted code.
export function gitInfo(root, paths = []) {
  const g = (...args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
  return { commit: g('rev-parse', '--short', 'HEAD') || null, dirty: !!g('status', '--porcelain', '--', ...paths) };
}

// Model ids that move under the same name. A round on one of them cannot be compared with a later round.
export function movingAlias(model) {
  return /(^|-)latest$|^(opus|sonnet|haiku|fable)$|-preview$|^gpt-[\w.]+-?chat-latest$/i.test(String(model || ''));
}

export const median = (xs) => {
  const s = [...xs].filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const range = (xs) => (xs.length ? [Math.min(...xs), Math.max(...xs)] : null);

// pass^k: the chance that k runs in a row all pass, estimated from n runs with c passes (tau-bench).
export function passHatK(n, c, k) {
  if (k > n) return null;
  let p = 1;
  for (let i = 0; i < k; i++) p *= (c - i) / (n - i);
  return Math.max(0, p);
}

// Deterministic generator (mulberry32, a public-domain algorithm), so a report gives the same interval every time it is printed.
function rng(seed = 42) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Paired comparison over cases: each case's mean score in the candidate minus its mean in the baseline, resampled
// by case (runs of one case are not independent). Returns the mean difference and a 95% interval.
export function pairedBootstrap(baseline, candidate, { iterations = 4000, seed = 42 } = {}) {
  const cases = Object.keys(candidate).filter((c) => baseline[c]?.length && candidate[c]?.length);
  const diffs = cases.map((c) => mean(candidate[c]) - mean(baseline[c]));
  if (!diffs.length) return null;
  const r = rng(seed);
  const sims = [];
  for (let i = 0; i < iterations; i++) {
    let sum = 0;
    for (let j = 0; j < diffs.length; j++) sum += diffs[Math.floor(r() * diffs.length)];
    sims.push(sum / diffs.length);
  }
  sims.sort((a, b) => a - b);
  return { cases: cases.length, diff: mean(diffs), low: sims[Math.floor(0.025 * iterations)], high: sims[Math.ceil(0.975 * iterations) - 1] };
}

// The verdict against a margin agreed before running (running-evals step 2). margin is how much worse still counts
// as "not worse" (0.05 = five points of pass rate).
export function verdict(ci, margin = 0.05) {
  if (!ci) return 'no-shared-cases';
  if (ci.low > 0) return 'better';
  if (ci.low >= -margin) return 'not-worse';
  if (ci.high < -margin) return 'worse';
  return 'inconclusive';
}

// Scores per case from a round's results.json: { case: [score per run] }.
export function scoresByCase(results, key = 'score') {
  const out = {};
  for (const r of results.runs || []) if (Number.isFinite(r[key])) (out[r.case] ||= []).push(r[key]);
  return out;
}

export function readResults(round) {
  const f = path.join(round, 'results.json');
  if (!fs.existsSync(f)) throw new Error(`${round} has no results.json; the round did not finish.`);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

// The comparison table of two rounds: per case median score, range and tokens, then the paired verdict.
export function compareRounds(base, cand, { margin = 0.05, k = 3 } = {}) {
  const b = scoresByCase(base); const c = scoresByCase(cand);
  const tok = (res, cs) => median((res.runs || []).filter((r) => r.case === cs).map((r) => r.tokens).filter(Number.isFinite));
  const rows = [...new Set([...Object.keys(b), ...Object.keys(c)])].sort().map((cs) => {
    const passes = (cand.runs || []).filter((r) => r.case === cs);
    return {
      case: cs,
      baseline: { median: median(b[cs] || []), range: range(b[cs] || []), runs: (b[cs] || []).length, tokens: tok(base, cs) },
      candidate: { median: median(c[cs] || []), range: range(c[cs] || []), runs: (c[cs] || []).length, tokens: tok(cand, cs), passHatK: passHatK(passes.length, passes.filter((r) => r.passed).length, k) },
      heldOut: passes.some((r) => r.heldOut),
    };
  });
  const tuned = (scores) => Object.fromEntries(Object.entries(scores).filter(([cs]) => !rows.find((r) => r.case === cs)?.heldOut));
  const ci = pairedBootstrap(tuned(b), tuned(c));
  const warnings = [];
  for (const [name, res] of [['baseline', base], ['candidate', cand]]) {
    if (movingAlias(res.model)) warnings.push(`${name} used ${res.model}, a name that moves to newer models; pin the exact version`);
    if (res.dirty) warnings.push(`${name} ran with uncommitted changes at ${res.commit}`);
    if (res.controls && !res.controls.trusted) warnings.push(`${name}: the checker failed its controls, so its scores are not trusted`);
  }
  if (base.model !== cand.model) warnings.push(`different models (${base.model} vs ${cand.model}): the difference may come from the model`);
  const runsPerCase = Math.min(...rows.map((r) => r.candidate.runs).filter(Boolean));
  if (runsPerCase < 5) warnings.push(`${runsPerCase} run(s) per case: enough for a first look, too few to decide (5 to 10)`);
  return { rows, ci, verdict: verdict(ci, margin), margin, warnings };
}

export function formatComparison(cmp) {
  const pct = (v) => (v === null || v === undefined ? '-' : `${Math.round(v * 100)}%`);
  const rng2 = (r) => (r ? `${pct(r[0])}-${pct(r[1])}` : '-');
  const lines = ['| case | baseline median (range) | candidate median (range) | pass^k | tokens base → cand |', '|---|---|---|---|---|'];
  for (const r of cmp.rows) lines.push(`| ${r.case}${r.heldOut ? ' (held out)' : ''} | ${pct(r.baseline.median)} (${rng2(r.baseline.range)}) | ${pct(r.candidate.median)} (${rng2(r.candidate.range)}) | ${pct(r.candidate.passHatK)} | ${r.baseline.tokens ?? '-'} → ${r.candidate.tokens ?? '-'} |`);
  lines.push('');
  if (cmp.ci) lines.push(`Paired difference over ${cmp.ci.cases} case(s): ${pct(cmp.ci.diff)} (95% interval ${pct(cmp.ci.low)} to ${pct(cmp.ci.high)}); margin ${pct(cmp.margin)} → **${cmp.verdict}**.`);
  else lines.push('No case ran in both rounds.');
  for (const w of cmp.warnings) lines.push(`- ${w}`);
  return lines.join('\n');
}

// What every arm of a `claude -p` eval run gets, from the config's `evals` block: the plugins to turn off (passed with
// --settings, so nothing is written to the project) and whether the base rules are injected (ZF_CORE_RULES=off when
// not). Plugins that change answers or tool output (context-mode, the companion setup installs, by default) would be
// measured as much as the skill if left on; a person lists their own style plugins in evals.pluginsOff. `on` names plugins to keep for one run (--plugins-on).
export const PLUGINS_OFF = ['context-mode@context-mode'];
export function runSetup(config = {}, { on = [], coreRules } = {}) {
  const off = (Array.isArray(config.evals?.pluginsOff) ? config.evals.pluginsOff : PLUGINS_OFF).filter((id) => !on.includes(id));
  const core = coreRules ?? config.evals?.coreRules ?? true;
  return {
    settings: JSON.stringify({ enabledPlugins: Object.fromEntries(off.map((id) => [id, false])) }),
    // An eval run is not the person's work: its failures stay out of the opt-in failure report.
    env: { ZF_TELEMETRY: 'off', ...(core === false ? { ZF_CORE_RULES: 'off' } : {}) },
    off, coreRules: core !== false,
  };
}
