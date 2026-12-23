import type { Text } from '@codemirror/state'
import { openTexts, versionsAt } from './utils'
import type { ServerEdit } from './workspace-edit'

// Every open text as it was when the server was asked.
type Asked = { server: string; root: string; before: ReadonlyMap<string, Text> }

const pathsIn = ({ steps }: ServerEdit) => steps.map((step) => (step.type === 'rename' ? step.from : step.path))

export const stalePaths = (edit: ServerEdit, { server, root, before }: Asked) => {
  const now = openTexts()
  const versions = versionsAt(server, root)
  const outdated = [...edit.versions].filter(([path, version]) => versions.has(path) && versions.get(path) !== version)
  return [...pathsIn(edit).filter((path) => now.get(path) !== before.get(path)), ...outdated.map(([path]) => path)]
}
