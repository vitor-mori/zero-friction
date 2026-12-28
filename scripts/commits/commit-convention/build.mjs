// Builds a commit message in the convention in effect: header, change lines, body, breaking change and issue key
// where the settings put them.
import { settingsOf } from './settings.mjs';

const rankOf = (settings, t) => { const i = settings.types.indexOf(t); return i < 0 ? settings.types.length : i; };

export function buildMessage({ type, scope = '', subject, body = '', breaking = '', issue = '', changes = [] }, { convention = 'conventional', settings = settingsOf({}) } = {}) {
  let sc = scope;
  if (breaking && settings.breaking === 'type') type = settings.breakingType;
  const bang = breaking && ['both', 'bang'].includes(settings.breaking);
  const footerBreak = breaking && ['both', 'footer'].includes(settings.breaking);
  const ordered = settings.changeLinesOrder === 'types' ? [...changes].sort((a, b) => rankOf(settings, a.type) - rankOf(settings, b.type)) : changes;
  const list = settings.changeLines ? ordered.map((c) => settings.changeLines.replace('{type}', c.type).replace('{text}', c.text)) : [];
  let subj = String(subject || '').trim().replace(/\.$/, '');
  if (issue && settings.issueKey === 'scope' && !sc) sc = issue;
  if (issue && settings.issueKey === 'subject') subj = `${issue} ${subj}`;
  const header = convention === 'conventional' ? `${type}${sc ? `(${sc})` : ''}${bang ? '!' : ''}: ${subj}` : subj;
  const parts = [header];
  if (list.length) parts.push('', ...list);
  if (body) parts.push('', String(body).trim());
  if (breaking && !footerBreak && !bang) parts.push('', String(breaking).trim());
  const footers = [];
  if (footerBreak) footers.push(`BREAKING CHANGE: ${String(breaking).trim()}`);
  if (issue && settings.issueKey === 'footer') footers.push(`${settings.issueFooter}: ${issue}`);
  if (footers.length) parts.push('', ...footers);
  return parts.join('\n') + '\n';
}
