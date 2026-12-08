// Kept out of constants.ts so this parser has no Lingui import and its tests run without the macro.
const SIMULATOR_ACTIONS = [
  'list',
  'boot',
  'install_app',
  'launch_app',
  'open_url',
  'snapshot',
  'tap',
  'type',
  'swipe',
  'press',
  'screenshot',
  'shutdown'
] as const

export type SimulatorAction = (typeof SIMULATOR_ACTIONS)[number]

export type SimulatorCall = {
  action: SimulatorAction
  device: string | null
  screenshot: string | null
  // The result without the device line, which the card shows in its header.
  output: string
}

const ACTIONS = SIMULATOR_ACTIONS.join('|')
// Claude names the tool `mcp__mood-code__simulator_tap`, Codex `simulator_tap`, OpenCode `Mood-code_simulator_tap`;
// Gemini puts it at the start of the call's title, which becomes the detail.
const NAME = new RegExp(`^(?:mcp__mood-code__|mood-code_)?simulator_(${ACTIONS})$`, 'i')
const TITLE = new RegExp(`^simulator_(${ACTIONS})(?![a-z_])`)
const DEVICE_LINE = /^Device: (.+)$/m
const SCREENSHOT_LINE = /^Screenshot saved to (.+\.png)$/m

const isAction = (value: string | undefined): value is SimulatorAction =>
  SIMULATOR_ACTIONS.some((action) => action === value)

export const simulatorCall = (name: string, detail: string, output: string | null): SimulatorCall | null => {
  const action = NAME.exec(name)?.[1] ?? TITLE.exec(detail)?.[1]
  if (!isAction(action)) return null
  const text = output ?? ''
  return {
    action,
    device: DEVICE_LINE.exec(text)?.[1]?.trim() ?? null,
    screenshot: SCREENSHOT_LINE.exec(text)?.[1]?.trim() ?? null,
    output: text.replace(DEVICE_LINE, '').trim()
  }
}
