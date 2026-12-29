import type { useNavigate } from '@tanstack/react-router'
import { isAppCovered } from '@/features/shell/covers'
import { CLOSE_WINDOW_COMMAND } from '@/features/shortcuts/constants'
import { useShortcuts } from '@/features/shortcuts/store'
import type { Command, FocusContext, KeyCombo, KeyOverrides } from '@/features/shortcuts/types'
import { commandForKeys, focusChain, formatCombo, keysOf, singleStep } from '@/features/shortcuts/utils'
import { i18n, translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { MenuCommand, MenuEntry, MenuSpec } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { APP_MENU_ITEMS, KEY_EVENT_VALUES, MENUS, NATIVE_COMBOS, NATIVE_TITLES } from './constants'
import type { MenuAction, MenuItemDef } from './types'

const EDITING_KEY = /^(Arrow(Up|Down|Left|Right)|Backspace|Delete|Home|End|PageUp|PageDown)$/

// A menu key reaches the web view only as a replay, which cannot type or move a caret: so only ⌘ chords text fields
// leave alone go on the menu, and chords a command claims in a shell (other ⌃ and ⌥ chords are the shell's).
const isMenuSafe = (command: Command, combo: KeyCombo) =>
  (combo.includes('Meta') && !EDITING_KEY.test(combo.split('+').at(-1) ?? '')) || command.inShell === true

// A macOS accelerator is one combination, so a two-step binding goes in the title instead: "Close All [⌘R W]".
const titleWithSteps = (title: string, command: Command | undefined, overrides: KeyOverrides) => {
  const binding = command ? keysOf(command, overrides) : null
  return binding && !singleStep(binding) ? `${title} [${formatCombo(binding)}]` : title
}

// A key shared by several items goes on the first one only. It replays the key, so focus still picks the command;
// the others run their own command directly.
const buildMenu = (commands: Record<string, Command>, overrides: KeyOverrides) => {
  const taken = new Set<string>(NATIVE_COMBOS)
  const actions = new Map<string, MenuAction>()

  const menuKeys = (commandIds: ReadonlyArray<string>) => {
    for (const id of commandIds) {
      const command = commands[id]
      const binding = command ? keysOf(command, overrides) : null
      const combo = binding && singleStep(binding)
      if (command && combo && isMenuSafe(command, combo) && !taken.has(combo)) {
        taken.add(combo)
        return combo
      }
    }
    return null
  }

  const entries = (items: ReadonlyArray<MenuItemDef>, path: string): Array<MenuEntry> =>
    items.flatMap((item): Array<MenuEntry> => {
      switch (item.kind) {
        case 'separator':
          return [{ type: 'separator' }]
        case 'native': {
          const title = NATIVE_TITLES[item.item]
          return [{ type: 'native', item: item.item, ...(title ? { title: translate(title) } : {}) }]
        }
        case 'submenu':
          return [
            { type: 'submenu', title: translate(item.title), items: entries(item.items, `${path}/${item.title.id}`) }
          ]
        case 'command':
        case 'byFocus': {
          const commandIds = item.kind === 'command' ? [item.command] : item.commands
          if (!commandIds.some((id) => id in commands)) return []
          const id = `${path}/${commandIds.join(',')}`
          const accelerator = menuKeys(commandIds)
          actions.set(id, accelerator ? { kind: 'keys', combo: accelerator, commandIds } : { kind: 'run', commandIds })
          const title = translate(item.title)
          const label = item.kind === 'command' ? titleWithSteps(title, commands[item.command], overrides) : title
          return [{ type: 'command', id, title: label, accelerator }]
        }
      }
    })

  const spec: MenuSpec = {
    app: entries(APP_MENU_ITEMS, 'App'),
    menus: MENUS.map((menu) => ({
      title: translate(menu.title),
      role: menu.role,
      items: entries(menu.items, menu.title.id)
    }))
  }
  return { spec, actions }
}

const keyValues = (code: string, shiftKey: boolean) => {
  const letter = /^Key([A-Z])$/.exec(code)?.[1]
  if (letter) return { key: shiftKey ? letter : letter.toLowerCase(), keyCode: letter.charCodeAt(0) }
  const digit = /^Digit([0-9])$/.exec(code)?.[1]
  if (digit) return { key: digit, keyCode: digit.charCodeAt(0) }
  const functionKey = /^F([0-9]+)$/.exec(code)?.[1]
  if (functionKey) return { key: code, keyCode: 111 + Number(functionKey) }
  return KEY_EVENT_VALUES[code] ?? { key: '', keyCode: 0 }
}

// Replaying the key sends it down the keydown path a real press takes: the shortcut handler, the key recorders,
// palettes and CodeMirror all see it with focus where it is.
const replayKeys = (target: Element, combo: KeyCombo, repeat: boolean) => {
  const parts = combo.split('+')
  const code = parts.at(-1) ?? ''
  const shiftKey = parts.includes('Shift')
  const event = new KeyboardEvent('keydown', {
    code,
    ...keyValues(code, shiftKey),
    ctrlKey: parts.includes('Ctrl'),
    altKey: parts.includes('Alt'),
    shiftKey,
    metaKey: parts.includes('Meta'),
    repeat,
    bubbles: true,
    cancelable: true,
    composed: true
  })
  target.dispatchEvent(event)
}

const commandByFocus = (candidates: ReadonlyArray<Command>, chain: ReadonlyArray<FocusContext>) => {
  if (candidates.length === 1) return candidates[0]
  for (const context of chain) {
    const match = candidates.find((command) => command.when === context)
    if (match) return match
  }
  return undefined
}

// The item shows the key of one of its commands. Where that key means nothing but another of them fits the focus, the
// item stands for that one, whose own key was changed.
export const replaysKeys = (
  combo: KeyCombo,
  candidates: ReadonlyArray<Command>,
  commands: Record<string, Command>,
  overrides: KeyOverrides,
  chain: ReadonlyArray<FocusContext>
) =>
  candidates.length === 1 ||
  commandForKeys(Object.values(commands), overrides, combo, chain) !== undefined ||
  commandByFocus(candidates, chain) === undefined

const runMenuCommand = (
  { id, repeat }: MenuCommand,
  actions: ReadonlyMap<string, MenuAction>,
  navigate: ReturnType<typeof useNavigate>
) => {
  // A menu click never reaches the web view, so it would leave a pending first step waiting to eat the next key.
  if (useShortcuts.getState().pendingKeys) useShortcuts.getState().setPendingKeys(null)
  const action = actions.get(id)
  if (!action || (isAppCovered() && !action.commandIds.includes(CLOSE_WINDOW_COMMAND))) return
  const target = document.activeElement ?? document.body
  const { commands, overrides } = useShortcuts.getState()
  const candidates = action.commandIds.flatMap((commandId) => commands[commandId] ?? [])
  const chain = focusChain(target)
  if (action.kind === 'keys' && replaysKeys(action.combo, candidates, commands, overrides, chain))
    return replayKeys(target, action.combo, repeat)
  if (!repeat) commandByFocus(candidates, chain)?.run({ target, navigate })
}

export const watchMenuBar = (navigate: ReturnType<typeof useNavigate>) => {
  let actions: ReadonlyMap<string, MenuAction> = new Map()
  let sent = ''
  const sync = () => {
    const { commands, overrides } = useShortcuts.getState()
    const menu = buildMenu(commands, overrides)
    actions = menu.actions
    // The menu bar is the app's; the main window sets it, and an IDE window only answers its items.
    if (isIdeWindow) return
    const json = JSON.stringify(menu.spec)
    if (json === sent) return
    sent = json
    ipc.menuSet(menu.spec).catch((error: unknown) => {
      sent = ''
      console.error('Could not set the menu', error)
    })
  }
  sync()
  const unsubscribe = useShortcuts.subscribe((state, previous) => {
    if (state.commands !== previous.commands || state.overrides !== previous.overrides) sync()
  })
  const stopLanguage = i18n.on('change', sync)
  const stopListening = ipc.onMenuCommand((command) => runMenuCommand(command, actions, navigate))
  return () => {
    unsubscribe()
    stopLanguage()
    void stopListening.then((stop) => stop())
  }
}
