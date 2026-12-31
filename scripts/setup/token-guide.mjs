#!/usr/bin/env node
// Says, for the git host and the tracker in the config, whether a token is needed in the plugin's
// options and, if so, which one, where to create it and with which permissions. A connection through
// a CLI that is logged in or through an MCP server needs no token: the option stays empty.
// Never prints a token. Usage: token-guide.mjs [--json] [--git-host <kind> --git-connection <c>] [--tracker <kind> --tracker-connection <c>]
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { optionsSet } from '../lib/plugin-options.mjs';

const REST = /\b(rest|api|http|token)\b/i;

// Where to create each token and the least it needs. Checked against the hosts' docs on 2026-12-14 (Bitbucket
// app passwords re-checked 2026-12-23);
// the page that creates the token is the final word on scope names.
const GUIDES = {
  github: {
    token: 'fine-grained personal access token',
    create: 'https://github.com/settings/personal-access-tokens/new',
    permissions: ['Repository access: only this repository', 'Pull requests: read and write', 'Contents: read and write (merge)', 'Checks and Commit statuses: read', 'Actions: read (pipeline logs); write to rerun and to cancel the runs a newer push replaced'],
    user: false,
    cli: 'gh auth login',
  },
  gitlab: {
    token: 'personal access token',
    create: 'https://gitlab.com/-/user_settings/personal_access_tokens',
    permissions: ['Scope api (read_api is not enough to open or merge a merge request)', 'An expiry date'],
    user: false,
    cli: 'glab auth login',
  },
  bitbucket: {
    token: 'Atlassian API token with scopes, app Bitbucket (app passwords were removed on 2026-07-28)',
    create: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    permissions: ['read:repository:bitbucket', 'read:pullrequest:bitbucket and write:pullrequest:bitbucket', 'read:pipeline:bitbucket (write:pipeline:bitbucket to rerun and to stop the pipelines a newer push replaced)'],
    user: true,
    cli: '',
  },
  jira: {
    token: 'Atlassian API token (classic, or with scopes for Jira)',
    create: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    permissions: ['With scopes: read:jira-work and write:jira-work', 'A classic token acts with your own Jira permissions'],
    user: true,
    cli: '',
  },
  linear: {
    token: 'personal API key',
    create: 'https://linear.app/settings/account/security',
    permissions: ['Read and write access to issues of the team'],
    user: false,
    cli: '',
  },
};

export function guide({ gitHost = {}, tracker = {} }, set = optionsSet()) {
  const one = (side, kind, connection, option) => {
    if (!kind || kind === 'none') return { side, kind: kind || 'none', needed: false, why: 'not used' };
    const rest = REST.test(connection || '');
    const g = GUIDES[kind];
    if (!rest) {
      return { side, kind, connection: connection || '', needed: false, option, set: set[option],
        why: connection ? `${connection} keeps its own login; leave the option empty${g?.cli ? ` (log in with ${g.cli})` : ''}` : 'no connection chosen yet' };
    }
    return { side, kind, connection, needed: true, option, set: set[option], userOption: g?.user ? 'api_user' : '', userSet: g?.user ? set.api_user : true, ...(g ? { token: g.token, create: g.create, permissions: g.permissions } : { why: `no guide for ${kind}: read the host's docs for its API token` }) };
  };
  // GitHub as both host and tracker shares one token.
  const sameGithub = gitHost.kind === 'github' && tracker.kind === 'github';
  return [
    one('git host', gitHost.kind, gitHost.connection, 'git_host_token'),
    { ...one('tracker', tracker.kind, tracker.connection, sameGithub ? 'git_host_token' : 'tracker_token') },
  ];
}

function text(rows) {
  const out = [];
  for (const r of rows) {
    if (!r.needed) { out.push(`${r.side} (${r.kind}): no token needed${r.why ? ` (${r.why})` : ''}${r.set ? '; one is set and unused' : ''}`); continue; }
    out.push(`${r.side} (${r.kind}, ${r.connection}): token needed in option ${r.option}: ${r.set ? 'set' : 'NOT SET'}${r.userOption ? `; ${r.userOption} (account email): ${r.userSet ? 'set' : 'NOT SET'}` : ''}`);
    if (r.token) out.push(`  what: ${r.token}`, `  create at: ${r.create}`, ...r.permissions.map((p) => `  - ${p}`));
  }
  out.push('Values go only into the /plugin configure dialog, never into the chat or a file. Scripts see them from the next session start.');
  return out.join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  let cfg;
  if (flags['git-host'] || flags.tracker) cfg = { gitHost: { kind: flags['git-host'], connection: flags['git-connection'] }, tracker: { kind: flags.tracker, connection: flags['tracker-connection'] } };
  else {
    const { configured, config } = loadConfig();
    if (!configured) { console.error('Not set up: pass --git-host/--git-connection and --tracker/--tracker-connection, or run after setup.'); process.exit(2); }
    cfg = config;
  }
  const rows = guide(cfg);
  console.log(flags.json ? JSON.stringify(rows, null, 2) : text(rows));
  process.exitCode = rows.some((r) => r.needed && (!r.set || !r.userSet)) ? 1 : 0;
}
