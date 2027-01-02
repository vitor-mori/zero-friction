// Checks one commit message (or PR title) against the convention in effect.
import { HEADER, settingsOf } from './settings.mjs';

// Returns the problems found.
export function checkMessage(message, { convention = 'conventional', settings = settingsOf({}), scopes = [] } = {}) {
  // `git commit -v` puts the diff below a scissors line in the message file; git drops it, and so does the check.
  const text = String(message || '').replace(/\r\n/g, '\n').split(/^# -{24} >8 -{24}$/m)[0].replace(/^#.*\n?/gm, '').trim();
  const errors = [];
  if (!text) return ['the message is empty'];
  const [header, second, ...rest] = text.split('\n');
  if (header.length > settings.maxHeader) errors.push(`the first line has ${header.length} characters; keep it to ${settings.maxHeader}`);
  if (second !== undefined && second.trim() !== '') errors.push('leave a blank line between the first line and the body');
  if (convention !== 'conventional') return errors;
  const m = HEADER.exec(header);
  if (!m) { errors.push('the first line should read "type(scope): subject", such as "fix(select): keep the value when options reload"'); return errors; }
  const { type, scope, bang, subject } = m.groups;
  if (!settings.types.includes(type)) errors.push(`"${type}" is not one of the types: ${settings.types.join(', ')}`);
  if (settings.scopes === 'none' && scope) errors.push('this project does not use scopes');
  if (settings.requireScope && !scope) errors.push('a scope is required');
  if (scope && scopes.length) for (const s of scope.split(/[,/]\s*/)) if (!scopes.includes(s.trim())) errors.push(`"${s.trim()}" is not a known scope: ${scopes.slice(0, 15).join(', ')}${scopes.length > 15 ? ', …' : ''}`);
  if (/\.$/.test(subject)) errors.push('no full stop at the end of the subject');
  const body = rest.join('\n');
  const footer = /^BREAKING[ -]CHANGE:/m.test(body);
  if (settings.breaking === 'type') {
    if (bang) errors.push(`this project marks a breaking change with the type "${settings.breakingType}", not "!"`);
    if (footer) errors.push(`this project marks a breaking change with the type "${settings.breakingType}", not a BREAKING CHANGE footer`);
  } else {
    if (bang && settings.breaking === 'footer') errors.push('this project marks a breaking change with the BREAKING CHANGE footer, not "!"');
    if (footer && settings.breaking === 'bang') errors.push('this project marks a breaking change with "!", not a footer');
    if (/^BREAKING[ -]CHANGE:\s*$/m.test(body)) errors.push('BREAKING CHANGE: needs the description on the same line');
    if (/^breaking[ -]change:/im.test(body) && !footer) errors.push('write the footer as "BREAKING CHANGE:" in capitals, or tools miss it');
    if (bang && !footer && !body.trim()) errors.push('"!" marks a breaking change: say in the body what breaks and how to migrate');
  }
  for (const f of settings.forbidFooters) if (new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'im').test(body)) errors.push(`this project does not allow a "${f}:" footer`);
  if (settings.changeLines) {
    const re = changeLineRegex(settings.changeLines);
    const lines = body.split('\n').filter((l) => re.test(l));
    // A line that starts like a change line but does not parse (a broken type) would be dropped by the renderer.
    const prefix = settings.changeLines.split('{type}')[0].trim();
    if (prefix) for (const l of body.split('\n')) if (l.trim().startsWith(prefix) && !re.test(l)) errors.push(`"${l.trim().slice(0, 60)}" starts like a change line but does not read as "${settings.changeLines}"`);
    if (!lines.length) errors.push(`list each change in the body as "${settings.changeLines.replace('{type}', 'type').replace('{text}', 'what changed')}"`);
    for (const l of lines) { const t = re.exec(l).groups.type; if (!settings.types.includes(t)) errors.push(`"${t}" in "${l.trim()}" is not one of the types`); }
    if (lines.length && settings.changeLinesFirst) {
      const firstText = body.split('\n').find((l) => l.trim());
      if (firstText !== undefined && !re.test(firstText)) errors.push('the change lines come first in the body, right after the blank line under the first line');
      else {
      const block = body.split('\n').filter((l) => l.trim());
      const lastLine = block.findIndex((l) => !re.test(l));
      if (lastLine >= 0 && block.slice(lastLine).some((l) => re.test(l))) errors.push('keep the change lines together, before any other text');
      }
    }
    if (settings.changeLinesOrder === 'types') {
      const rank = lines.map((l) => settings.types.indexOf(re.exec(l).groups.type));
      const bad = rank.findIndex((r, i) => i > 0 && r >= 0 && rank[i - 1] > r);
      if (bad > 0) errors.push(`order the change lines by type as listed (${settings.types.join(', ')}): "${lines[bad].trim()}" comes before "${lines[bad - 1].trim()}"`);
    }
  }
  return errors;
}

// "- [{type}] {text}" as a pattern with named groups.
export function changeLineRegex(template) {
  const esc = String(template).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\\{type\\}', '(?<type>[a-z][a-z0-9-]*)').replace('\\{text\\}', '(?<text>\\S.*)');
  return new RegExp(`^\\s*${esc}\\s*$`);
}
