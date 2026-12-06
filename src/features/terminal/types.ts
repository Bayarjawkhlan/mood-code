export type TerminalTab = {
  id: string
  title: string
  // One pane, or two side by side after a split.
  paneIds: Array<string>
  activePaneId: string
}

// `cwdKey` is the active project key (project id or scratch folder) the tab started in; null outside any.
export type ProjectTerminalTab = TerminalTab & { cwdKey: string | null }

export type CloseTarget = { kind: 'tab' | 'pane'; id: string }
