// The worktrees the plugin makes, after worktree-create.mjs: their slots and ports, removing, finishing and sweeping
// them, and their per-folder plugins. The code lives in worktrees/, one module per concern; this file is the one
// import path the scripts and hooks use.
export { linkedWorktrees } from './worktree-paths.mjs';
export { DEFAULT_SERVICES, servicesOf, portsFor, portShiftOf, portsOf, testPortsOf, fillPorts, playgroundUrl, nextSlot, writeSlot, adoptWorktrees, readSlot } from './worktrees/ports.mjs';
export { isCodegraphDaemon, stopCodegraph } from './worktrees/codegraph.mjs';
export { removeWorktree, porcelainPath, removeLinkOnly, dropBranch } from './worktrees/remove.mjs';
export { worktreeWork, markFinished, finishWorktree, lastTouched, sweepWorktrees, finishedWorktrees } from './worktrees/finish.mjs';
export { worktreeOfBranch, lockedWorktrees } from './worktrees/list.mjs';
export { syncWorktreePlugins } from './worktrees/plugins.mjs';
export { nxExec, warmNxGraph } from './worktrees/nx-graph.mjs';
