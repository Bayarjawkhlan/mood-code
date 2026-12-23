import { RESERVED_COMBOS } from '@/features/shortcuts/constants'
import type { Command, KeyBinding, KeyOverrides } from '@/features/shortcuts/types'
import { findConflict, isTypingSafe, parseBinding } from '@/features/shortcuts/utils'
import type { PluginCommandEntry } from './contributions'

export type TakenKey = { title: string; keys: string; by: Command['title'] | null }

type Registry = { commands: ReadonlyArray<Command>; overrides: KeyOverrides }

type BuiltCommands = { commands: Array<Command>; taken: Record<string, TakenKey> }

// `registry` holds everybody else's commands. A key that is taken stays with its owner: the plugin's command comes
// without one, and the user can still give it a key of their choice.
export const buildCommands = (
  entries: ReadonlyArray<PluginCommandEntry>,
  registry: Registry,
  run: (entry: PluginCommandEntry) => void
): BuiltCommands => {
  const commands: Array<Command> = []
  const taken: Record<string, TakenKey> = {}
  for (const entry of entries) {
    const wanted = entry.wanted === null ? null : parseBinding(entry.wanted)
    let defaultKeys: KeyBinding | null = null
    if (wanted) {
      const reservedBy = RESERVED_COMBOS[wanted] ?? null
      const others = [...registry.commands, ...commands]
      const holder = findConflict(others, registry.overrides, entry.id, wanted)
      if (reservedBy === null && !holder && isTypingSafe(wanted)) defaultKeys = wanted
      else taken[entry.id] = { title: entry.command.title, keys: wanted, by: holder?.title ?? reservedBy }
    }
    commands.push({
      id: entry.id,
      title: entry.command.title,
      category: 'Plugins',
      source: entry.plugin.name,
      defaultKeys,
      when: 'always',
      run: () => run(entry)
    })
  }
  return { commands, taken }
}
