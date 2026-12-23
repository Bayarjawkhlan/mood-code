import type { Schedule } from './types'

type Scope = Pick<Schedule, 'folder' | 'workspace' | 'runsOn' | 'choice'>

// What the owner always allows was decided for one agent, with one access level, in one place.
export const isSameScope = (a: Scope, b: Scope) =>
  a.folder === b.folder &&
  a.workspace === b.workspace &&
  a.runsOn === b.runsOn &&
  a.choice.instanceId === b.choice.instanceId &&
  a.choice.access === b.choice.access
