import { msg, t } from '@lingui/core/macro'
import { searchText, translate } from '@/lib/i18n'
import { CATEGORY_LABELS, COMMAND_CATEGORIES, MODIFIERS, NAMED_KEYS, OLD_DEFAULTS, THREAD_SELECTOR } from './constants'
import type {
  Command,
  CommandCategory,
  CommandWhen,
  FocusContext,
  KeyBinding,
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

export const parseBinding = (value: unknown): KeyBinding | null => {
  if (typeof value !== 'string') return null
  const steps = value.split(' ')
  return steps.length <= 2 && steps.every((step) => parseCombo(step)) ? (value as KeyBinding) : null
}

export const keys = (value: string): KeyBinding => {
  const binding = parseBinding(value)
  if (!binding) throw new Error(`Invalid key binding: ${value}`)
  return binding
}

// The composer handles this key itself. Registered as a command it would never reach the composer's menus and lists.
export const SUGGEST_PROMPTS_COMMAND: Command = {
  id: 'composer.suggestPrompts',
  title: msg`Suggest prompts for an empty message`,
  category: 'Thread',
  defaultKeys: keys('Tab'),
  when: 'composer',
  rebindable: false,
  run: () => {}
}

export const stepsOf = (binding: KeyBinding) => binding.split(' ') as [KeyCombo] | [KeyCombo, KeyCombo]

export const singleStep = (binding: KeyBinding) => (binding.includes(' ') ? null : (binding as KeyCombo))

export const thenStep = (first: KeyCombo, second: KeyCombo) => `${first} ${second}` as KeyBinding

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

export const formatStep = (combo: KeyCombo) => {
  const { code, modifiers } = split(combo)
  return modifiers.map((modifier) => modifier.symbol).join('') + codeLabel(code)
}

const speakStep = (combo: KeyCombo) => {
  const { code, modifiers } = split(combo)
  const key = NAMED_KEYS[code]
  const spoken = modifiers.map((modifier) => translate(modifier.spoken))
  return [...spoken, key ? translate(key.spoken) : codeLabel(code)].join(' ')
}

export const formatCombo = (binding: KeyBinding) => stepsOf(binding).map(formatStep).join(' ')

export const speakCombo = (binding: KeyBinding) => stepsOf(binding).map(speakStep).join(', then ')

// Without ⌘, ⌃ or ⌥ a shortcut would fire while typing; function keys type nothing, so they may stand alone.
// A second step only follows a first, so it may be a plain key.
export const isTypingSafe = (binding: KeyBinding) => {
  const { code, modifiers } = split(stepsOf(binding)[0])
  return FUNCTION_KEY.test(code) || modifiers.some((modifier) => modifier.name !== 'Shift')
}

const FOCUS_SELECTORS: ReadonlyArray<[FocusContext, string]> = [
  ['palette', '[cmdk-root], [data-shortcut-context="palette"]'],
  ['terminal', '[data-terminal-panel]'],
  ['excerpts', '[data-excerpts]'],
  ['editor', '[data-shortcut-context="editor"]'],
  // The find bar, a rename and the like stand in the editor, but what is typed there is not the file.
  ['field', '[data-shortcut-context="editor"] :is(input, textarea)'],
  // A tree row, not the tree: the inline name fields inside it keep their own keys.
  ['files', '[data-shortcut-context="files"] [role="treeitem"]'],
  ['composer', '[data-composer-input]'],
  ['thread', THREAD_SELECTOR]
]

// With nothing focused (a click on plain text leaves focus on <body>) the focused split still counts as the thread,
// where there is one: a page without threads keeps keys such as ⌘F for itself.
export const focusChain = (target: EventTarget | null): Array<FocusContext> => {
  if (!(target instanceof Element) || target === document.body)
    return document.querySelector(THREAD_SELECTOR) ? ['thread'] : []
  const chain = FOCUS_SELECTORS.filter(([, selector]) => target.closest(selector)).map(([context]) => context)
  return chain.includes('composer') && !chain.includes('thread') ? [...chain, 'thread'] : chain
}

export const keysOf = (command: Command, overrides: KeyOverrides) =>
  command.rebindable !== false && command.id in overrides ? (overrides[command.id] ?? null) : command.defaultKeys

export const isOverridden = (command: Command, overrides: KeyOverrides) => command.id in overrides

export const withKeys = (overrides: KeyOverrides, command: Command, combo: KeyBinding | null): KeyOverrides => {
  const { [command.id]: _previous, ...rest } = overrides
  return combo === command.defaultKeys ? rest : { ...rest, [command.id]: combo }
}

const standsDownIn = ({ unless }: Pick<Command, 'unless'>, context: FocusContext | 'always') =>
  [unless ?? []].flat().some((item) => item === context)

const startsWith = (binding: KeyBinding | null, typed: KeyBinding) =>
  binding !== null && (binding === typed || binding.startsWith(`${typed} `))

// The command whose binding begins with the typed keys; when its binding is longer, the typed keys are a prefix.
// The command of the innermost focused context wins; an `always` command answers everywhere else. Within a context
// the user's own binding beats a default it collides with, so a new default never takes over a key the user chose.
export const commandForKeys = (
  commands: ReadonlyArray<Command>,
  overrides: KeyOverrides,
  typed: KeyBinding,
  chain: ReadonlyArray<FocusContext>
) => {
  const matches = commands
    .filter(
      (command) =>
        startsWith(keysOf(command, overrides), typed) && !chain.some((context) => standsDownIn(command, context))
    )
    .sort((a, b) => Number(isOverridden(b, overrides)) - Number(isOverridden(a, overrides)))
  for (const context of chain) {
    const match = matches.find((command) => command.when === context)
    if (match) return match
  }
  return matches.find((command) => command.when === 'always')
}

const isEditorPart = (when: CommandWhen) => when === 'excerpts' || when === 'editor'

const isThreadPart = (when: CommandWhen) => when === 'composer' || when === 'thread'

// Two contexts overlap when focus can be in both at once: `always` covers all, the composer sits in a thread and
// excerpts sit in the editor.
const overlaps = (a: Pick<Command, 'when' | 'unless'>, b: Pick<Command, 'when' | 'unless'>) => {
  if (standsDownIn(a, b.when) || standsDownIn(b, a.when)) return false
  return (
    a.when === b.when ||
    a.when === 'always' ||
    b.when === 'always' ||
    (isThreadPart(a.when) && isThreadPart(b.when)) ||
    (isEditorPart(a.when) && isEditorPart(b.when))
  )
}

// Equal bindings clash, and so does a binding that is another's first step: the longer one could never be typed.
const keysClash = (a: KeyBinding | null, b: KeyBinding | null) =>
  a !== null && b !== null && (startsWith(a, b) || startsWith(b, a))

export const findConflict = (
  commands: ReadonlyArray<Command>,
  overrides: KeyOverrides,
  commandId: string,
  binding: KeyBinding
) => {
  const own = commands.find((command) => command.id === commandId) ?? { when: 'always' as const }
  return commands.find(
    (command) => command.id !== commandId && keysClash(keysOf(command, overrides), binding) && overlaps(command, own)
  )
}

// One entry per binding: the commands bound to it, and the two-step ones it is the first step of, that clash in an
// overlapping context. Two-step bindings that only share a first step are fine.
export const listConflicts = (commands: ReadonlyArray<Command>, overrides: KeyOverrides): Array<KeyConflict> => {
  const bound = commands.flatMap((command) => {
    const binding = keysOf(command, overrides)
    return binding ? [{ command, binding }] : []
  })
  const bindings = [...new Set(bound.map((entry) => entry.binding))]
  return bindings.flatMap((combo) => {
    const members = bound.filter((entry) => startsWith(entry.binding, combo))
    const clashing = members.filter((entry) =>
      members.some(
        (other) =>
          other !== entry &&
          (entry.binding === combo || other.binding === combo) &&
          keysClash(entry.binding, other.binding) &&
          overlaps(entry.command, other.command)
      )
    )
    return clashing.length > 1 ? [{ combo, commands: clashing.map((entry) => entry.command) }] : []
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
      return t`In the terminal`
    case 'excerpts':
      return t`In an editor with many files`
    case 'editor':
      return t`In the editor`
    case 'files':
      return t`In the Files tree`
    case 'composer':
      return t`In the message box`
    case 'thread':
      return t`In a thread`
  }
}

const groupByCategory = (commands: ReadonlyArray<Command>) =>
  COMMAND_CATEGORIES.map((category: CommandCategory) => ({
    category,
    commands: commands.filter((command) => command.category === category)
  })).filter((group) => group.commands.length > 0)

// The palette lists a plugin's commands under the plugin's own name.
export const paletteGroups = (commands: ReadonlyArray<Command>) =>
  groupByCategory(commands).flatMap((group) => {
    const sources = [...new Set(group.commands.map((command) => command.source))]
    return sources.map((source) => ({
      key: `${group.category}\n${source ?? ''}`,
      heading: source ?? CATEGORY_LABELS[group.category],
      commands: group.commands.filter((command) => command.source === source)
    }))
  })

export const matchesQuery = (command: Command, overrides: KeyOverrides, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const combo = keysOf(command, overrides)
  const haystack = [
    searchText(command.title),
    searchText(CATEGORY_LABELS[command.category]),
    command.source?.toLowerCase() ?? '',
    combo ? formatCombo(combo).toLowerCase() : '',
    combo ? speakCombo(combo).toLowerCase() : ''
  ]
  return haystack.some((text) => text.includes(needle))
}

export const hintText = (hint: RecordHint, label: (combo: KeyCombo) => string) => {
  switch (hint.kind) {
    case 'reserved': {
      const action = translate(hint.action)
      return t`${{ keys: label(hint.combo) }} is ${action} on macOS. Pick another combination.`
    }
    case 'noModifier':
      return t`${{ keys: label(hint.combo) }} would fire while you type. Add ⌘, ⌃ or ⌥.`
  }
}

export const keysButtonFor = (commandId: string) =>
  document.querySelector<HTMLButtonElement>(`[data-keys-for="${CSS.escape(commandId)}"]`)
