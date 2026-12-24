import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { PluginCommandLine, PluginManifest } from '@/lib/ipc'

const MAX_NAMES = 8

// Names of contributions only. Commands, permissions and hosts are always shown in full.
export const capNames = (names: ReadonlyArray<string>) => ({
  shown: names.slice(0, MAX_NAMES),
  more: Math.max(0, names.length - MAX_NAMES)
})

export const newFirst = <Item>(items: ReadonlyArray<Item>, isNew: (item: Item) => boolean) => [
  ...items.filter(isNew),
  ...items.filter((item) => !isNew(item))
]

// What needs the most care comes first, so nobody has to scroll to find it.
export const byCare = (commands: ReadonlyArray<PluginCommandLine>) =>
  newFirst(
    newFirst(commands, (command) => command.isNew),
    (command) => command.runsAnyCode
  )

export const commandName = ({ title, id }: PluginCommandLine) => title ?? id

export const runsPluginFile = ({ line }: PluginCommandLine) => line.includes('{plugin}/')

// By position, because a jump to the bottom passes the end without ever showing it.
export const isPast = (endTop: number, viewBottom: number) => endTop <= viewBottom + 1

export type AccessSection = 'commands' | 'permissions' | 'hosts'

export const accessSections = (
  { permissions, network }: Pick<PluginManifest, 'permissions' | 'network'>,
  commands: ReadonlyArray<PluginCommandLine>
) =>
  [
    { id: 'commands', count: commands.length },
    { id: 'permissions', count: permissions.length },
    { id: 'hosts', count: network.length }
  ].flatMap(({ id, count }) => (count > 0 ? [id as AccessSection] : []))

export const commandNote = ({ allowArgs, allowStdin }: PluginCommandLine): MessageDescriptor | null => {
  if (allowStdin && allowArgs) return msg`The plugin can send it any input and add any arguments.`
  if (allowStdin) return msg`The plugin can send it any input.`
  return allowArgs ? msg`The plugin can add any arguments.` : null
}
