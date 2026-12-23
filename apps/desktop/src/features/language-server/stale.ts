import type { Text } from '@codemirror/state'
import { openTexts, versionsAt } from './utils'
import type { ServerEdit } from './workspace-edit'

// Every open text as it was when the server was asked, and when that was, for the files on disk.
export type Before = { texts: ReadonlyMap<string, Text>; at: number }

export const nowAsking = (): Before => ({ texts: openTexts(), at: Date.now() })

type Asked = { server: string; root: string; before: Before }

const pathsIn = ({ steps }: ServerEdit) => steps.map((step) => (step.type === 'rename' ? step.from : step.path))

// Files the server answered for in a version that is no longer the open one.
export const outdatedPaths = ({ versions }: ServerEdit, server: string, root: string) => {
  const now = versionsAt(server, root)
  return [...versions].filter(([path, version]) => now.has(path) && now.get(path) !== version).map(([path]) => path)
}

export const changedSince = ({ texts }: Before) => {
  const now = openTexts()
  return [...new Set([...texts.keys(), ...now.keys()])].filter((path) => now.get(path) !== texts.get(path))
}

export const isStale = (edit: ServerEdit, { server, root, before }: Asked) => {
  const changed = changedSince(before)
  return outdatedPaths(edit, server, root).length > 0 || pathsIn(edit).some((path) => changed.includes(path))
}
