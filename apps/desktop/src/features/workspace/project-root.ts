import { useWorkspace } from './store'

// A thread on another machine has a worktree path that means nothing here.
const worktrees = () =>
  useWorkspace
    .getState()
    .threads.flatMap(({ worktree, environmentId, projectId }) =>
      worktree?.path && environmentId === undefined ? [{ root: worktree.path.replace(/\/+$/, ''), projectId }] : []
    )

// The folder a file belongs to: a project, or a project's worktree.
export const projectRootOf = (path: string) => {
  const projects = useWorkspace.getState().projects.map((project) => project.path)
  return [...projects, ...worktrees().map(({ root }) => root)].reduce<string | null>(
    (deepest, root) => (path.startsWith(`${root}/`) && root.length > (deepest?.length ?? 0) ? root : deepest),
    null
  )
}

// The project's own folder for a worktree of it, where the packages are that Git does not check out.
export const mainFolderOf = (root: string) => {
  const { projects } = useWorkspace.getState()
  const owner = worktrees().find((worktree) => worktree.root === root)?.projectId
  return projects.find(({ id, path }) => id === owner && path !== root)?.path ?? null
}
