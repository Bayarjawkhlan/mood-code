export type TerminalTab = {
  id: string
  title: string
  // One pane, or two side by side after a split.
  paneIds: Array<string>
  activePaneId: string
}
