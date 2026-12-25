import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { WorktreeEntry } from '@/lib/ipc'

export type ListedWorktree = { project: Project; entry: WorktreeEntry }

// Each project runs several git commands per worktree, so 99 projects are not asked at once.
const PROJECTS_AT_ONCE = 4

// What Rust reports when it could not count the commits.
const UNREADABLE = 0xffffffff

export const isUnreadable = (entry: WorktreeEntry) => entry.unpushed === UNREADABLE

// Null when Git could not count them.
export const unpushedOf = (entry: WorktreeEntry) => (isUnreadable(entry) ? null : entry.unpushed)

export const isClean = ({ missing, uncommitted, unpushed, ignored }: WorktreeEntry) =>
  !missing && uncommitted === 0 && unpushed === 0 && ignored.count === 0 && ignored.complete

// Two projects inside one repository both list its worktrees; a worktree's folder carries the id of the one it is for.
const isMadeFor = (project: Project, entry: WorktreeEntry) => entry.path.includes(`/${project.id.toLowerCase()}/`)

export const listWorktrees = async (
  projects: ReadonlyArray<Project>,
  location: string,
  withSize = false
): Promise<Array<ListedWorktree>> => {
  const found = new Map<string, ListedWorktree>()
  const waiting = [...projects]
  const work = async () => {
    for (let project = waiting.shift(); project; project = waiting.shift()) {
      // A project folder that is gone or not a git repository has none.
      const entries = await ipc.worktreeList(project.path, location, withSize).catch(() => [])
      for (const entry of entries) {
        if (!found.has(entry.path) || isMadeFor(project, entry)) found.set(entry.path, { project, entry })
      }
    }
  }
  await Promise.all(Array.from({ length: PROJECTS_AT_ONCE }, work))
  return [...found.values()].toSorted(
    (a, b) => a.project.name.localeCompare(b.project.name) || (a.entry.branch ?? '').localeCompare(b.entry.branch ?? '')
  )
}
