// The setup script for a Claude Code cloud environment, which installs the add-ons `addons.cloud.install` names.
import { addonsConfig } from './settings.mjs';
import { COMPANIONS } from './companions.mjs';

export function cloudScript(config) {
  const tools = addonsConfig(config).cloud.install;
  const lines = ['#!/bin/bash', '# Claude Code cloud environment setup script (zero-friction add-ons). Cached with the environment for about two days.', 'set -e', '[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0'];
  if (tools.includes('rtk')) lines.push('command -v rtk >/dev/null && rtk gain >/dev/null 2>&1 || curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh');
  // The npm release first (versioned, checked by npm); codegraph's own script only where npm is missing.
  if (tools.includes('codegraph')) lines.push('command -v codegraph >/dev/null || { command -v npm >/dev/null && npm install -g @colbymchenry/codegraph; } || curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.sh | sh');
  if (tools.includes('plugins')) for (const c of COMPANIONS) if (!addonsConfig(config).plugins.skip.includes(c.id)) lines.push(`claude plugin marketplace add ${c.repo} --scope project >/dev/null 2>&1 || true; claude plugin install ${c.id} --scope project || true`);
  if (tools.includes('ffmpeg')) lines.push('command -v ffmpeg >/dev/null || { S=$([ "$(id -u)" = 0 ] || echo sudo -n); $S apt-get update && $S env DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg; }');
  return lines.join('\n') + '\n';
}
