import { COMMAND_CATEGORIES, MODIFIERS, NAMED_KEYS } from './constants'
import type { Command, CommandCategory, CommandContext, KeyCombo, KeyOverrides, RecordHint } from './types'

const FUNCTION_KEY = /^F([1-9]|1[0-9])$/
const CHARACTER_KEY = /^(Key[A-Z]|Digit[0-9])$/
const MODIFIER_NAMES: ReadonlyArray<string> = MODIFIERS.map((modifier) => modifier.name)

const isKnownCode = (code: string) => CHARACTER_KEY.test(code) || FUNCTION_KEY.test(code) || code in NAMED_KEYS

const split = (combo: KeyCombo) => {
  const parts = combo.split('+')
  const code = parts.at(-1) ?? ''
  const modifiers = MODIFIERS.filter((modifier) => parts.includes(modifier.name))
  return { code, modifiers }
}

export const parseCombo = (value: unknown): KeyCombo | null => {
  if (typeof value !== 'string') return null
  const parts = value.split('+')
  const code = parts.pop()
  if (!code || !isKnownCode(code)) return null
  const order = parts.map((part) => MODIFIER_NAMES.indexOf(part))
  const isCanonical = order.every((index, position) => index !== -1 && index > (order[position - 1] ?? -1))
  return isCanonical ? (value as KeyCombo) : null
}

export const keys = (value: string): KeyCombo => {
  const combo = parseCombo(value)
  if (!combo) throw new Error(`Invalid key combination: ${value}`)
  return combo
}

// Matched on `event.code`: with ⌥ held, macOS changes `event.key` (⌥B gives "∫"), and ⇧ turns "[" into "{".
export const comboFromEvent = (event: KeyboardEvent): KeyCombo | null => {
  if (!isKnownCode(event.code)) return null
  const held = MODIFIERS.filter((modifier) => event[modifier.flag]).map((modifier) => modifier.name)
  return [...held, event.code].join('+') as KeyCombo
}

export const heldModifiers = (event: KeyboardEvent) =>
  MODIFIERS.filter((modifier) => event[modifier.flag])
    .map((modifier) => modifier.symbol)
    .join('')

const codeLabel = (code: string) => NAMED_KEYS[code]?.label ?? code.replace(/^(Key|Digit)/, '')

export const formatCombo = (combo: KeyCombo) => {
  const { code, modifiers } = split(combo)
  return modifiers.map((modifier) => modifier.symbol).join('') + codeLabel(code)
}

export const titleWithKeys = (label: string, combo: KeyCombo | null) =>
  combo ? `${label} (${formatCombo(combo)})` : label

export const speakCombo = (combo: KeyCombo) => {
  const { code, modifiers } = split(combo)
  return [...modifiers.map((modifier) => modifier.spoken), NAMED_KEYS[code]?.spoken ?? codeLabel(code)].join(' ')
}

// Without ⌘, ⌃ or ⌥ a shortcut would fire while typing; function keys type nothing, so they may stand alone.
export const isTypingSafe = (combo: KeyCombo) => {
  const { code, modifiers } = split(combo)
  return FUNCTION_KEY.test(code) || modifiers.some((modifier) => modifier.name !== 'Shift')
}

export const contextOf = (target: EventTarget | null): CommandContext => {
  if (!(target instanceof Element)) return 'global'
  if (target.closest('[data-composer-input]')) return 'composer'
  if (target.closest('[data-shortcut-context="editor"]')) return 'editor'
  return 'global'
}

export const keysOf = (command: Command, overrides: KeyOverrides) =>
  command.id in overrides ? (overrides[command.id] ?? null) : command.defaultKeys

export const isOverridden = (command: Command, overrides: KeyOverrides) => command.id in overrides

export const withKeys = (overrides: KeyOverrides, command: Command, combo: KeyCombo | null): KeyOverrides => {
  const { [command.id]: _previous, ...rest } = overrides
  return combo === command.defaultKeys ? rest : { ...rest, [command.id]: combo }
}

// A command bound to a context wins over a global one on the same keys.
export const commandForKeys = (
  commands: ReadonlyArray<Command>,
  overrides: KeyOverrides,
  combo: KeyCombo,
  context: CommandContext
) => {
  const matches = commands.filter((command) => keysOf(command, overrides) === combo)
  return (
    matches.find((command) => command.when === context && context !== 'global') ??
    matches.find((command) => (command.when ?? 'global') === 'global')
  )
}

export const findConflict = (
  commands: ReadonlyArray<Command>,
  overrides: KeyOverrides,
  commandId: string,
  combo: KeyCombo
) => commands.find((command) => command.id !== commandId && keysOf(command, overrides) === combo)

export const contextLabel = (context: CommandContext | undefined) => {
  switch (context) {
    case undefined:
    case 'global':
      return null
    case 'editor':
      return 'In the editor'
    case 'composer':
      return 'In the message box'
  }
}

export const groupByCategory = (commands: ReadonlyArray<Command>) =>
  COMMAND_CATEGORIES.map((category: CommandCategory) => ({
    category,
    commands: commands.filter((command) => command.category === category)
  })).filter((group) => group.commands.length > 0)

export const matchesQuery = (command: Command, overrides: KeyOverrides, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const combo = keysOf(command, overrides)
  const haystack = [command.title, command.category, combo ? formatCombo(combo) : '', combo ? speakCombo(combo) : '']
  return haystack.some((text) => text.toLowerCase().includes(needle))
}

export const hintText = (hint: RecordHint, label: (combo: KeyCombo) => string) => {
  switch (hint.kind) {
    case 'reserved':
      return `${label(hint.combo)} is ${hint.action} on macOS. Pick another combination.`
    case 'noModifier':
      return `${label(hint.combo)} would fire while you type. Add ⌘, ⌃ or ⌥.`
  }
}

export const keysButtonFor = (commandId: string) =>
  document.querySelector<HTMLButtonElement>(`[data-keys-for="${CSS.escape(commandId)}"]`)
