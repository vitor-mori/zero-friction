// What the mods keep in the session's $.state (hooks/mods.jsx), named by "types" in .claude-plugin/plugin.json.
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'none' | number

declare module 'claude-code' {
  interface PluginState {
    'zero-friction': { effort: Effort | null }
  }
}
