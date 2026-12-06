import { COMMAND_CATEGORIES, MODIFIERS, NAMED_KEYS, OLD_DEFAULTS } from './constants'
import type {
  Command,
  CommandCategory,
  CommandWhen,
  FocusContext,
  KeyCombo,
  KeyConflict,
  KeyOverrides,
  RecordHint
} from './types'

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

export const speakCombo = (combo: KeyCombo) => {
  const { code, modifiers } = split(combo)
  return [...modifiers.map((modifier) => modifier.spoken), NAMED_KEYS[code]?.spoken ?? codeLabel(code)].join(' ')
}

// Without ⌘, ⌃ or ⌥ a shortcut would fire while typing; function keys type nothing, so they may stand alone.
export const isTypingSafe = (combo: KeyCombo) => {
  const { code, modifiers } = split(combo)
  return FUNCTION_KEY.test(code) || modifiers.some((modifier) => modifier.name !== 'Shift')
}

const FOCUS_SELECTORS: ReadonlyArray<[FocusContext, string]> = [
  ['palette', '[cmdk-root], [data-shortcut-context="palette"]'],
  ['terminal', '[data-terminal-panel]'],
  ['editor', '[data-shortcut-context="editor"]'],
  ['composer', '[data-composer-input]'],
  ['session', '[data-shortcut-context="session"]']
]

// With nothing focused (a click on plain text leaves focus on <body>) the focused split still counts as the session.
export const focusChain = (target: EventTarget | null): Array<FocusContext> => {
  if (!(target instanceof Element) || target === document.body) return ['session']
  const chain = FOCUS_SELECTORS.filter(([, selector]) => target.closest(selector)).map(([context]) => context)
  return chain.includes('composer') && !chain.includes('session') ? [...chain, 'session'] : chain
}

export const keysOf = (command: Command, overrides: KeyOverrides) =>
  command.rebindable !== false && command.id in overrides ? (overrides[command.id] ?? null) : command.defaultKeys

export const isOverridden = (command: Command, overrides: KeyOverrides) => command.id in overrides

export const withKeys = (overrides: KeyOverrides, command: Command, combo: KeyCombo | null): KeyOverrides => {
  const { [command.id]: _previous, ...rest } = overrides
  return combo === command.defaultKeys ? rest : { ...rest, [command.id]: combo }
}

// The command of the innermost focused context wins; an `always` command answers everywhere else. Within a context
// the user's own binding beats a default it collides with, so a new default never takes over a key the user chose.
export const commandForKeys = (
  commands: ReadonlyArray<Command>,
  overrides: KeyOverrides,
  combo: KeyCombo,
  chain: ReadonlyArray<FocusContext>
) => {
  const matches = commands
    .filter((command) => keysOf(command, overrides) === combo && !(command.unless && chain.includes(command.unless)))
    .sort((a, b) => Number(isOverridden(b, overrides)) - Number(isOverridden(a, overrides)))
  for (const context of chain) {
    const match = matches.find((command) => command.when === context)
    if (match) return match
  }
  return matches.find((command) => command.when === 'always')
}

const isSessionPart = (when: CommandWhen) => when === 'composer' || when === 'session'

// Two contexts overlap when focus can be in both at once: `always` covers all, the composer sits in a session.
const overlaps = (a: CommandWhen, b: CommandWhen) =>
  a === b || a === 'always' || b === 'always' || (isSessionPart(a) && isSessionPart(b))

export const findConflict = (
  commands: ReadonlyArray<Command>,
  overrides: KeyOverrides,
  commandId: string,
  combo: KeyCombo
) => {
  const when = commands.find((command) => command.id === commandId)?.when ?? 'always'
  return commands.find(
    (command) => command.id !== commandId && keysOf(command, overrides) === combo && overlaps(command.when, when)
  )
}

export const listConflicts = (commands: ReadonlyArray<Command>, overrides: KeyOverrides): Array<KeyConflict> => {
  const byCombo = new Map<KeyCombo, Array<Command>>()
  for (const command of commands) {
    const combo = keysOf(command, overrides)
    if (combo) byCombo.set(combo, [...(byCombo.get(combo) ?? []), command])
  }
  return [...byCombo].flatMap(([combo, bound]) => {
    const clashing = bound.filter((command) =>
      bound.some((other) => other !== command && overlaps(command.when, other.when))
    )
    return clashing.length > 1 ? [{ combo, commands: clashing }] : []
  })
}

// Keys where a user binding now shares keys with another command's default, as new defaults can create on upgrade.
export const overrideConflicts = (commands: ReadonlyArray<Command>, overrides: KeyOverrides) =>
  listConflicts(commands, overrides).filter(
    (conflict) =>
      conflict.commands.some((command) => isOverridden(command, overrides)) &&
      conflict.commands.some((command) => !isOverridden(command, overrides))
  )

// Drops saved bindings that equal a default changed since the snapshot was written, so they follow the new default.
export const migrateOverrides = (overrides: KeyOverrides, savedVersion: number) => {
  const migrated = { ...overrides }
  for (const [version, oldDefaults] of Object.entries(OLD_DEFAULTS)) {
    if (Number(version) <= savedVersion) continue
    for (const [commandId, combos] of Object.entries(oldDefaults)) {
      const combo = migrated[commandId]
      if (combo && combos.includes(combo)) delete migrated[commandId]
    }
  }
  return migrated
}

export const contextLabel = (when: CommandWhen) => {
  switch (when) {
    case 'always':
      return null
    case 'terminal':
      return 'In the terminal'
    case 'editor':
      return 'In the editor'
    case 'composer':
      return 'In the message box'
    case 'session':
      return 'In a session'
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
