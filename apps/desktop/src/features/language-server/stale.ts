import type { Text } from '@codemirror/state'
import { openTexts, versionsAt } from './utils'
import type { ServerEdit } from './workspace-edit'

// Every open text as it was when the server was asked.
type Asked = { server: string; root: string; before: ReadonlyMap<string, Text> }

const pathsIn = ({ steps }: ServerEdit) => steps.map((step) => (step.type === 'rename' ? step.from : step.path))

// Files the server answered for in a version that is no longer the open one.
export const outdatedPaths = ({ versions }: ServerEdit, server: string, root: string) => {
  const now = versionsAt(server, root)
  return [...versions].filter(([path, version]) => now.has(path) && now.get(path) !== version).map(([path]) => path)
}

export const changedSince = (before: ReadonlyMap<string, Text>) => {
  const now = openTexts()
  return [...new Set([...before.keys(), ...now.keys()])].filter((path) => now.get(path) !== before.get(path))
}

export const isStale = (edit: ServerEdit, { server, root, before }: Asked) => {
  const changed = changedSince(before)
  return outdatedPaths(edit, server, root).length > 0 || pathsIn(edit).some((path) => changed.includes(path))
}
