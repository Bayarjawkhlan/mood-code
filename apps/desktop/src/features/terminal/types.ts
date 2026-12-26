export type TerminalTab = {
  id: string
  // The user's rename; null shows the command name or the computed "Terminal N".
  customTitle: string | null
  // Set once for a tab opened to run one command; such a tab takes no number.
  commandTitle: string | null
  // One pane, or two side by side after a split.
  paneIds: Array<string>
  activePaneId: string
}

// `cwdKey` is the active project key (project id or scratch folder) the tab started in; null outside any.
export type ProjectTerminalTab = TerminalTab & { cwdKey: string | null }

export type CloseTarget = { kind: 'tab' | 'pane'; id: string }

export type TerminalRun = { command: string; title?: string }

export type PaneActivity = 'running' | 'idle' | 'exited'
