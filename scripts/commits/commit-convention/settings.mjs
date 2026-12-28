// The `commits` and `changelog` settings with their defaults, and the Conventional Commits header.
export const PRESET_TYPES = ['feat', 'fix', 'perf', 'refactor', 'docs', 'style', 'test', 'build', 'ci', 'chore', 'revert'];
export const HEADER = /^(?<type>[a-z][a-z0-9-]*)(?:\((?<scope>[^()\r\n]+)\))?(?<bang>!)?: (?<subject>\S.*)$/;

export function settingsOf(config = {}) {
  const c = config.commits || {};
  const l = config.changelog || {};
  return {
    convention: ['auto', 'conventional', 'none'].includes(c.convention) ? c.convention : 'auto',
    types: Array.isArray(c.types) && c.types.length ? c.types : PRESET_TYPES,
    scopes: ['auto', 'projects', 'any', 'none', 'list'].includes(c.scopes) ? c.scopes : 'auto',
    scopeList: Array.isArray(c.scopeList) ? c.scopeList : [],
    projectScopes: ['none', 'libraries', 'all'].includes(c.projectScopes) ? c.projectScopes : 'none',
    requireScope: c.requireScope === true,
    maxHeader: Number.isInteger(c.maxHeader) && c.maxHeader >= 20 ? c.maxHeader : 100,
    issueKey: ['footer', 'subject', 'scope', 'none'].includes(c.issueKey) ? c.issueKey : 'footer',
    issueFooter: typeof c.issueFooter === 'string' && c.issueFooter ? c.issueFooter : 'Refs',
    language: typeof c.language === 'string' ? c.language : '',
    breaking: ['both', 'bang', 'footer', 'type'].includes(c.breaking) ? c.breaking : 'both',
    breakingType: typeof c.breakingType === 'string' && c.breakingType ? c.breakingType : 'breaking',
    changeLines: typeof c.changeLines === 'string' ? c.changeLines : '',
    changeLinesOrder: c.changeLinesOrder === 'types' ? 'types' : 'any',
    changeLinesFirst: c.changeLinesFirst === true,
    forbidFooters: Array.isArray(c.forbidFooters) ? c.forbidFooters : [],
    landing: ['squash', 'single', 'merge'].includes(c.landing) ? c.landing : 'squash',
    command: typeof c.command === 'string' ? c.command : '',
    check: typeof c.check === 'string' ? c.check : '',
    changelogSource: ['auto', 'commits', 'files', 'buffer', 'none'].includes(l.source) ? l.source : 'auto',
    changelogTool: typeof l.tool === 'string' ? l.tool : '',
    preview: typeof l.preview === 'string' ? l.preview : '',
  };
}
