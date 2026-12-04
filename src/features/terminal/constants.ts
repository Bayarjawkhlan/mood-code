export const DEFAULT_TERMINAL_FONT_SIZE = 13

export const MAX_PANES_PER_TAB = 2

export const TERMINAL_PANEL_ATTRIBUTE = 'data-terminal-panel'

// xterm theme keys mapped to the `--ansi-*` variables in globals.css.
export const ANSI_COLOURS = [
  ['black', '--ansi-black'],
  ['red', '--ansi-red'],
  ['green', '--ansi-green'],
  ['yellow', '--ansi-yellow'],
  ['blue', '--ansi-blue'],
  ['magenta', '--ansi-magenta'],
  ['cyan', '--ansi-cyan'],
  ['white', '--ansi-white'],
  ['brightBlack', '--ansi-bright-black'],
  ['brightRed', '--ansi-bright-red'],
  ['brightGreen', '--ansi-bright-green'],
  ['brightYellow', '--ansi-bright-yellow'],
  ['brightBlue', '--ansi-bright-blue'],
  ['brightMagenta', '--ansi-bright-magenta'],
  ['brightCyan', '--ansi-bright-cyan'],
  ['brightWhite', '--ansi-bright-white']
] as const
