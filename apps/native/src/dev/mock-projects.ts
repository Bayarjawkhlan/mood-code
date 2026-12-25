import type {
  Command,
  CommandResult,
  EnvironmentChoice,
  Event,
  FolderView,
  ModelPick,
  ProjectDetail,
  ProjectRemovalLook,
  ProjectView,
  ProtocolError,
  RemovedWorktreeView,
  ThreadSummary,
  WorktreeLook,
  WorktreeMergeLook,
  WorktreeRef,
  WorktreeView
} from '@mood-code/protocol'

const MB = 1024 * 1024

type ProjectCommand = Extract<
  Command,
  {
    type:
      | 'getProject'
      | 'getProjectPicture'
      | 'listFolders'
      | 'addProject'
      | 'changeProject'
      | 'previewProjectRemoval'
      | 'removeProject'
      | 'listWorktrees'
      | 'previewWorktreeRemoval'
      | 'removeWorktree'
      | 'keepWorktree'
      | 'previewWorktreeMerge'
      | 'mergeWorktree'
      | 'mergeIntoParent'
      | 'bringBackWorktree'
  }
>

type Answer = { result: CommandResult } | { error: ProtocolError }

type World = {
  projects: () => ProjectView[]
  put: (projects: ProjectView[]) => void
  threads: Map<string, ThreadSummary>
  updateThread: (id: string, patch: Partial<ThreadSummary>) => void
  broadcast: (event: Event) => void
  environments: EnvironmentChoice[]
  nextId: (prefix: string) => string
}

const refuse = (code: ProtocolError['code'], message: string): Answer => ({
  error: { code, message, retryable: false }
})

// A small drawing, so that a picture can be told from a drawn icon.
const PICTURE =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAASUExURezp4RsaF7fQ5llYUzVQaGCo7FtHxF0AAAAHdElNRQfqDBkOEy29RFe9AAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTI1VDE0OjE5OjQ1KzAwOjAwd4QSowAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0yNVQxNDoxOTo0NSswMDowMAbZqh8AAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMjVUMTQ6MTk6NDUrMDA6MDBRzIvAAAAAeElEQVRYw+2VQQ7AIAgELbj//3LTGD1VoZCmjdm57YEROUAphBDyUw4PbwrEJZBk/cKgToGmJrCawk4CZ6aAAgq+FFQANSFAIywAloa+lXWW6xDcb/Z+F2SWAaMFud5UmWZTYJEWiDGDBy0E64chXN9+Ee2fkJ05ATOCBUtl5Fo9AAAAAElFTkSuQmCC'

const TREE: Record<string, string[]> = {
  '': ['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'archive', 'work'],
  Documents: ['notes', 'projects', 'taxes'],
  'Documents/projects': [
    'cli-tools',
    'design-system',
    'invoice-approval-service-team',
    'ledger-api',
    'mood-code',
    'notes-sync',
    'playground',
    'portfolio',
    'weather-app',
    'a-very-long-folder-name-that-somebody-gave-to-a-repository-with-too-many-words'
  ],
  'Documents/projects/design-system': ['docs', 'packages', 'scripts'],
  archive: Array.from({ length: 640 }, (_, index) => `client-${String(index + 1).padStart(3, '0')}-site`),
  work: ['handover', 'talks']
}

const GIT = new Set([
  'cli-tools',
  'design-system',
  'invoice-approval-service-team',
  'ledger-api',
  'mood-code',
  'notes-sync',
  'portfolio',
  'weather-app'
])
const HOME = '/Users/me'

const REMOTE_TREE: Record<string, string[]> = { '': ['bench', 'services'], services: ['gateway', 'worker'] }

type Worktree = WorktreeView & { bytes: number }

const worktree = (patch: Partial<Worktree> & Pick<Worktree, 'id' | 'projectId' | 'branch'>): Worktree => ({
  base: 'main',
  folder: `~/.mood/worktrees/${patch.id}`,
  missing: false,
  merged: true,
  uncommitted: 0,
  unpushed: 0,
  ignored: { count: 0, complete: true },
  size: null,
  threads: [],
  kept: false,
  state: ['merged into main'],
  blocked: null,
  mergeThreadId: null,
  bytes: 180 * MB,
  ...patch
})

const START: Worktree[] = [
  worktree({
    id: 'wt-branch',
    projectId: 'p-mood',
    branch: 'mood/working-branch-not-showing-updates',
    merged: false,
    uncommitted: 3,
    unpushed: 2,
    ignored: { count: 14, complete: true },
    threads: [{ threadId: 't-branch', title: 'Working Branch Not Showing Updates', settled: false, running: false }],
    state: ['2 commits not in main', '3 files not committed'],
    mergeThreadId: 't-branch',
    bytes: 1540 * MB
  }),
  worktree({
    id: 'wt-signing',
    projectId: 'p-mood',
    branch: 'mood/rotate-key',
    base: 'mood/release',
    merged: false,
    uncommitted: 4,
    threads: [{ threadId: 't-signing', title: 'Rotate the Updater Signing Key', settled: false, running: false }],
    state: ['4 files not merged into its parent'],
    bytes: 620 * MB
  }),
  worktree({
    id: 'wt-layout',
    projectId: 'p-mood',
    branch: 'mood/layout-overhaul',
    merged: false,
    uncommitted: 11,
    threads: [{ threadId: 't-layout', title: 'Desktop Workspace Layout Overhaul', settled: false, running: true }],
    state: ['11 files not committed'],
    blocked: '“Desktop Workspace Layout Overhaul” is still running in this worktree.',
    bytes: 2210 * MB
  }),
  worktree({
    id: 'wt-forecast',
    projectId: 'p-weather',
    branch: 'mood/hourly-forecast-chart',
    threads: [{ threadId: 't-settled-15', title: 'Hourly Forecast Chart', settled: true, running: false }],
    kept: true,
    bytes: 88 * MB
  }),
  worktree({
    id: 'wt-loose',
    projectId: 'p-weather',
    branch: null,
    base: null,
    merged: false,
    state: ['on no branch'],
    bytes: 91 * MB
  }),
  worktree({
    id: 'wt-ledger',
    projectId: 'p-ledger',
    branch: 'mood/ledger-export',
    merged: false,
    unreadable: true,
    threads: [{ threadId: 't-limit', title: 'Ledger Export to CSV', settled: false, running: false }],
    state: ['what is not merged could not be read'],
    mergeThreadId: 't-limit',
    bytes: 240 * MB
  }),
  worktree({
    id: 'wt-gone',
    projectId: 'p-weather',
    branch: 'mood/radar-tiles',
    missing: true,
    state: ['its folder is gone'],
    bytes: 0
  })
]

const REMOVED: RemovedWorktreeView[] = [
  {
    projectId: 'p-portfolio',
    branch: 'mood/portfolio-copy-pass',
    base: 'main',
    threads: [{ threadId: 't-snoozed', title: 'Portfolio Copy Pass', settled: false, running: false }]
  },
  {
    projectId: 'p-mood',
    branch: 'mood/terminal-history-search',
    base: 'main',
    threads: [{ threadId: 't-settled-13', title: 'Terminal History Search', settled: true, running: false }]
  }
]

export function createMockProjects(world: World) {
  const models = new Map<string, ModelPick>()
  const access = new Map<string, ProjectDetail['access']>()
  const worktreeOff = new Set<string>()
  const ownNames = new Map<string, string>()
  let worktrees = START
  let removed = REMOVED
  let looks = 0
  const lookIds = new Map<string, string>()
  // The first act on these finds something new, as when an agent went on meanwhile.
  const surprises = new Set(['p-cli', 'wt-forecast', 'merge:t-branch'])

  const newLook = (key: string) => {
    const id = `look-${++looks}`
    lookIds.set(key, id)
    return id
  }
  const find = (id: string) => world.projects().find((project) => project.id === id)
  const isRemote = (project: ProjectView) => project.environmentName !== undefined
  const threadsIn = (id: string) => [...world.threads.values()].filter((thread) => thread.projectId === id)

  const detail = (project: ProjectView): ProjectDetail => ({
    project,
    shortName: ownNames.get(project.id) ?? null,
    model: models.get(project.id) ?? null,
    access: access.get(project.id) ?? 'autoEdits',
    worktreeDefault: !worktreeOff.has(project.id),
    threads: threadsIn(project.id).length
  })

  const patch = (id: string, change: Partial<ProjectView>) =>
    world.put(world.projects().map((project) => (project.id === id ? { ...project, ...change } : project)))

  const letters = (name: string) =>
    name
      .split(/[^a-z0-9]+/i)
      .map((part) => part.charAt(0))
      .join('')
      .slice(0, 2)
      .toUpperCase()

  const change = (project: ProjectView, command: Extract<ProjectCommand, { type: 'changeProject' }>['change']) => {
    const { id } = project
    switch (command.type) {
      case 'name':
        return patch(id, { name: command.name, ...(!ownNames.has(id) && { shortName: letters(command.name) }) })
      case 'shortName':
        if (command.shortName === null) ownNames.delete(id)
        else ownNames.set(id, command.shortName)
        return patch(id, { shortName: command.shortName ?? letters(project.name) })
      case 'color':
        return patch(id, { color: command.color })
      case 'icon':
        return patch(id, { icon: command.icon ?? undefined, pictureId: undefined })
      case 'pinned':
        return patch(id, { pinned: command.pinned })
      case 'hidden':
        return patch(id, { hidden: command.hidden })
      case 'archived':
        return patch(id, { archived: command.archived })
      case 'model':
        return models.set(id, command.model)
      case 'access':
        models.set(id, models.get(id) ?? { providerId: 'claude:default', model: 'claude-opus-5-5', effort: null })
        return access.set(id, command.access)
      case 'followLast':
        access.delete(id)
        return models.delete(id)
      case 'worktreeDefault':
        return command.on ? worktreeOff.delete(id) : worktreeOff.add(id)
    }
  }

  const removalLook = (project: ProjectView): ProjectRemovalLook => {
    const list = threadsIn(project.id)
    return {
      id: newLook(project.id),
      title: `Remove ${project.name} from the list?`,
      text: `Its ${list.length} threads are removed from Mood Code. The folder ${project.path} stays as it is.`,
      threads: list.length,
      running: list.filter(({ status }) => status === 'running').length
    }
  }

  const folders = (path: string, environmentId: string | undefined): FolderView[] | null => {
    const names = (environmentId === undefined ? TREE : REMOTE_TREE)[path]
    if (!names) return TREE[path.split('/').slice(0, -1).join('/')] || path.includes('/') ? [] : null
    return names.map((name) => {
      const full = `${HOME}/${path === '' ? name : `${path}/${name}`}`
      const project = world.projects().find((one) => one.path === full && !isRemote(one))
      return {
        name,
        ...((GIT.has(name) || name.endsWith('-site')) && environmentId === undefined && { git: true }),
        ...(project && environmentId === undefined && { projectId: project.id })
      }
    })
  }

  const worktreeAt = (ref: WorktreeRef) =>
    worktrees.find((one) =>
      ref.type === 'listed' ? one.id === ref.worktreeId : one.threads.some(({ threadId }) => threadId === ref.threadId)
    )

  const removeLook = (one: Worktree): WorktreeLook => {
    const isLoose = one.branch === null
    const losesWork = isLoose || one.uncommitted > 0 || !one.merged
    const isUnknown = one.unreadable === true
    const lines = [
      ...(one.uncommitted > 0
        ? [
            `${one.uncommitted} files are not committed and are deleted for good: src/lib/git.ts, src/features/git/branch-label.tsx and ${one.uncommitted - 2} more.`
          ]
        : []),
      ...(isLoose ? ['2 commits are on no branch, so they are lost with the worktree.'] : []),
      ...(isUnknown ? [`Git could not compare ${one.branch} with ${one.base}, so commits may not be merged yet.`] : []),
      ...(!one.merged && !isLoose && !isUnknown
        ? [`2 commits are not in ${one.base}. They stay on the branch ${one.branch}.`]
        : []),
      ...(one.ignored.count > 0
        ? [`${one.ignored.count} files that Git ignores are deleted too, .env.local among them.`]
        : [])
    ]
    return {
      id: newLook(one.id),
      title: `Delete the worktree of ${one.branch ?? 'wt-loose'}?`,
      lines: lines.length > 0 ? lines : ['Everything in it is merged. Its branch is kept.'],
      losesWork,
      uncommitted: one.uncommitted,
      unmerged: one.merged || isUnknown ? 0 : 2,
      ...(isUnknown && { unmergedUnknown: true }),
      ignored: one.ignored.count > 0 ? one.ignored : null,
      confirm: losesWork
        ? isLoose
          ? 'Delete the worktree and lose 2 commits? This cannot be undone.'
          : isUnknown
            ? 'Delete the worktree although it is not known what is merged?'
            : `Delete the worktree and lose ${one.uncommitted} changed files? This cannot be undone.`
        : null,
      ...(isLoose && {
        loose: {
          count: 2,
          named: [
            { commit: '9f2c1ab4e0', summary: 'Try the new chart library for the hourly view' },
            { commit: '41d0e77c21', summary: 'Keep the axis labels on small screens' }
          ]
        }
      })
    }
  }

  const mergeLook = (one: Worktree, commits: number): WorktreeMergeLook => ({
    id: newLook(`merge:${one.threads[0]?.threadId ?? ''}`),
    title: `Merge ${one.branch} into ${one.base}?`,
    text: `Brings the commits of ${one.branch} into ${one.base}. If the two conflict nothing is merged and the worktree stays as it is.`,
    branch: one.branch ?? '',
    base: one.base ?? '',
    commits,
    squashTitle: 'Working Branch Not Showing Updates',
    afterwards: 'The thread stays. When you go on with it, it gets a new worktree.',
    ignoredText: `${one.ignored.count} files that Git ignores are deleted with the worktree, .env.local among them.`,
    ...(one.unreadable && {
      removeBlocked: 'Its thread is waiting for the usage limit, so the worktree stays.',
      ignoredText: null
    })
  })

  const drop = (one: Worktree) => {
    worktrees = worktrees.filter((other) => other !== one)
    if (one.branch !== null && one.threads.length > 0)
      removed = [
        { projectId: one.projectId, branch: one.branch, base: one.base ?? 'main', threads: one.threads },
        ...removed
      ]
    for (const { threadId } of one.threads) {
      const thread = world.threads.get(threadId)
      if (thread?.worktree) world.updateThread(threadId, { worktree: { ...thread.worktree, state: 'removed' } })
    }
  }

  const answer = (command: ProjectCommand): Answer => {
    switch (command.type) {
      case 'getProject': {
        const project = find(command.projectId)
        return project
          ? { result: { type: 'getProject', project: detail(project) } }
          : refuse('notFound', 'There is no such project.')
      }
      case 'getProjectPicture': {
        const project = find(command.projectId)
        if (!project?.pictureId) return refuse('invalidState', 'This project has no picture.')
        return {
          result: {
            type: 'getProjectPicture',
            pictureId: project.pictureId,
            picture: { mediaType: 'image/png', dataBase64: PICTURE }
          }
        }
      }
      case 'listFolders': {
        const list = folders(command.path, command.environmentId)
        if (!list) return refuse('notFound', 'This folder is not there any more.')
        return {
          result: {
            type: 'listFolders',
            home: HOME,
            path: command.path,
            folders: list.slice(0, 500),
            truncated: list.length > 500
          }
        }
      }
      case 'addProject': {
        const path = `${HOME}/${command.path}`
        const environment = world.environments.find(({ environmentId }) => environmentId === command.environmentId)
        const environmentName = command.environmentId === undefined ? undefined : environment?.name
        const known = world.projects().find((one) => one.path === path && one.environmentName === environmentName)
        if (known) return { result: { type: 'addProject', project: known, isNew: false } }
        const name = command.path.split('/').at(-1) ?? 'folder'
        const project: ProjectView = {
          id: world.nextId('p'),
          name,
          path,
          shortName: letters(name),
          color: 'teal',
          pinned: false,
          archived: false,
          ...(environmentName !== undefined && { environmentName })
        }
        world.put([...world.projects(), project])
        return { result: { type: 'addProject', project, isNew: true } }
      }
      case 'changeProject': {
        const project = find(command.projectId)
        if (!project) return refuse('notFound', 'There is no such project.')
        if (isRemote(project) && command.change.type !== 'hidden')
          return refuse('invalidState', 'This project belongs to another computer. Change it in Mood Code there.')
        change(project, command.change)
        return { result: { type: 'changeProject', project: detail(find(project.id) ?? project) } }
      }
      case 'previewProjectRemoval': {
        const project = find(command.projectId)
        return project
          ? { result: { type: 'previewProjectRemoval', look: removalLook(project) } }
          : refuse('notFound', 'There is no such project.')
      }
      case 'removeProject': {
        const project = find(command.projectId)
        if (!project) return refuse('notFound', 'There is no such project.')
        const isOld = lookIds.get(project.id) !== command.lookId
        if (isOld || surprises.delete(project.id)) {
          const look = removalLook(project)
          return { result: { type: 'removeProject', done: false, look: { ...look, running: 1 } } }
        }
        for (const thread of threadsIn(project.id)) {
          world.threads.delete(thread.id)
          world.broadcast({ type: 'threadRemoved', threadId: thread.id })
        }
        world.put(world.projects().filter(({ id }) => id !== project.id))
        return { result: { type: 'removeProject', done: true, look: null } }
      }
      case 'listWorktrees':
        return {
          result: {
            type: 'listWorktrees',
            worktrees: worktrees
              .filter((one) => command.projectId === undefined || one.projectId === command.projectId)
              .map(({ bytes, ...one }) => ({ ...one, size: command.withSize && !one.missing ? bytes : null })),
            removed: removed.filter((one) => command.projectId === undefined || one.projectId === command.projectId)
          }
        }
      case 'previewWorktreeRemoval': {
        const one = worktreeAt(command.worktree)
        if (!one) return refuse('notFound', 'This worktree is gone.')
        if (one.blocked !== null) return refuse('invalidState', one.blocked)
        return { result: { type: 'previewWorktreeRemoval', look: removeLook(one) } }
      }
      case 'removeWorktree': {
        const one = worktreeAt(command.worktree)
        if (!one) return refuse('notFound', 'This worktree is gone.')
        const isOld = lookIds.get(one.id) !== command.lookId
        if (isOld || surprises.delete(one.id)) {
          const next: Worktree = { ...one, uncommitted: one.uncommitted + 5, merged: one.merged }
          worktrees = worktrees.map((other) => (other === one ? next : other))
          return { result: { type: 'removeWorktree', done: false, look: removeLook(next), branchDeleted: false } }
        }
        drop(one)
        return { result: { type: 'removeWorktree', done: true, look: null, branchDeleted: one.merged } }
      }
      case 'keepWorktree': {
        const one = worktreeAt(command.worktree)
        if (!one) return refuse('notFound', 'This worktree is gone.')
        worktrees = worktrees.map((other) => (other === one ? { ...one, kept: command.keep } : other))
        return { result: { type: 'keepWorktree' } }
      }
      case 'previewWorktreeMerge': {
        const one = worktreeAt({ type: 'thread', threadId: command.threadId })
        return one
          ? { result: { type: 'previewWorktreeMerge', look: mergeLook(one, 2) } }
          : refuse('notFound', 'This worktree is gone.')
      }
      case 'mergeWorktree': {
        const one = worktreeAt({ type: 'thread', threadId: command.threadId })
        if (!one) return refuse('notFound', 'This worktree is gone.')
        const key = `merge:${command.threadId}`
        const isOld = lookIds.get(key) !== command.lookId
        lookIds.delete(key)
        if (isOld || surprises.delete(key))
          return {
            result: {
              type: 'mergeWorktree',
              done: false,
              look: mergeLook(one, 3),
              commit: null,
              removed: false,
              problem: null
            }
          }
        if (command.removeWorktree) drop(one)
        else
          worktrees = worktrees.map((other) =>
            other === one
              ? { ...one, merged: true, uncommitted: 0, state: ['merged into main'], mergeThreadId: null }
              : other
          )
        return {
          result: {
            type: 'mergeWorktree',
            done: true,
            look: null,
            commit: '7b3e9d1',
            removed: command.removeWorktree,
            problem: null,
            branchDeleted: command.deleteBranch
          }
        }
      }
      case 'mergeIntoParent': {
        const thread = world.threads.get(command.threadId)
        const files = thread?.worktree?.unmergedFiles ?? 0
        if (!thread?.worktree?.intoParent || files === 0)
          return refuse('invalidState', 'There is nothing to merge into the parent.')
        world.updateThread(thread.id, { worktree: { ...thread.worktree, unmergedFiles: 0 } })
        return { result: { type: 'mergeIntoParent', files } }
      }
      case 'bringBackWorktree': {
        const one = removed.find(({ threads }) => threads.some(({ threadId }) => threadId === command.threadId))
        if (!one) return refuse('invalidState', 'Its worktree is still there.')
        removed = removed.filter((other) => other !== one)
        worktrees = [
          worktree({
            id: world.nextId('wt'),
            projectId: one.projectId,
            branch: one.branch,
            base: one.base,
            threads: one.threads
          }),
          ...worktrees
        ]
        const thread = world.threads.get(command.threadId)
        if (thread) world.updateThread(thread.id, { worktree: { branch: one.branch, base: one.base, state: 'here' } })
        return {
          result: {
            type: 'bringBackWorktree',
            notice:
              one.projectId === 'p-portfolio'
                ? 'The worktree is back in ~/.mood/worktrees, because something else is in its old folder now.'
                : null
          }
        }
      }
    }
  }
  return { answer }
}
