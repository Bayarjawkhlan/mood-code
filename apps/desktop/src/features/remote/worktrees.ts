import type { CommandOf, Outcome, WorktreeRef, WorktreeView } from '@mood-code/protocol'
import { parseRemoteKey, remoteKey } from '@/features/environments/mirror'
import { relayToEnvironment } from '@/features/environments/utils'
import { mergeFilesIntoParent, parentMergeBusyText } from '@/features/orchestration/utils'
import { useSettings } from '@/features/settings/store'
import { isWorktreePinned, useRail } from '@/features/sidebar/store'
import { bringBackWorktree, isRunning } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import { localProjects } from '@/features/workspace/utils'
import { listWorktrees } from '@/features/worktrees/listing'
import { removalBlock } from '@/features/worktrees/questions'
import { isMade, threadsOn, unusedTargets, worktreeTarget } from '@/features/worktrees/targets'
import {
  localProjectOf,
  mergeThreadWorktree,
  readWorktreeState,
  removeThreadWorktree,
  removeThreadlessWorktree,
  runningProblem
} from '@/features/worktrees/utils'
import { isLocal } from './desktop'
import { fingerprintOf } from './fingerprint'
import { lookShelf } from './looks'
import { errorText, failure, noProject, noThread, ok, projectOf } from './lookup'
import { mergeLook, removalLook, toRemovedViews, toWorktreeView } from './worktree-views'
import type { RemovalFacts } from './worktree-views'

type WorktreeCommand = CommandOf<
  | 'listWorktrees'
  | 'previewWorktreeRemoval'
  | 'removeWorktree'
  | 'previewWorktreeMerge'
  | 'mergeWorktree'
  | 'mergeIntoParent'
  | 'keepWorktree'
  | 'bringBackWorktree'
>

const threadsNow = () => useWorkspace.getState().threads

// Archived threads too: their worktree stays until somebody removes it.
const threadHere = (threadId: string) =>
  threadsNow().find((thread) => thread.id === threadId && thread.environmentId === undefined)

const locationNow = () => useSettings.getState().worktreeLocation

const cannotRead = () =>
  failure(
    'invalidState',
    'Git could not read this worktree, so what would be lost is not known. Look at it on the desktop.'
  )

type Found = {
  project: Project
  path: string | null
  // The worktree's own folder, while `path` is the project's folder in it.
  target: string | null
  branch: string | null
  base: string | null
  unpushed: number
  threads: ReadonlyArray<Thread>
  // The thread whose worktree it is; undefined for one that no thread uses anymore.
  owner: Thread | undefined
}

type Lookup = { ok: true; found: Found } | { ok: false; refusal: Outcome }

const refused = (refusal: Outcome): Lookup => ({ ok: false, refusal })

const ownWorktree = (thread: Thread | undefined, threadId: string): Lookup => {
  if (!thread) return refused(noThread(threadId))
  const { worktree } = thread
  const project = localProjectOf(thread)
  if (!worktree || !project) return refused(failure('invalidState', 'This thread has no worktree.'))
  const target = worktreeTarget(worktree)
  return {
    ok: true,
    found: {
      project,
      path: worktree.path,
      target,
      branch: worktree.branch,
      base: worktree.base,
      unpushed: 0,
      threads: target === null ? [thread] : threadsOn(threadsNow(), target),
      owner: thread
    }
  }
}

const listedWorktree = async (projectId: string, worktreeId: string): Promise<Lookup> => {
  const project = projectOf(projectId)
  if (!project) return refused(noProject(projectId))
  for (const { entry } of await listWorktrees([project], locationNow())) {
    if ((await fingerprintOf(entry.path)) !== worktreeId) continue
    const threads = threadsOn(threadsNow(), entry.path)
    const owner = threads.find((thread) => thread.worktree)
    if (owner) return ownWorktree(owner, owner.id)
    const { path, branch, unpushed } = entry
    return { ok: true, found: { project, path, target: path, branch, base: null, unpushed, threads, owner: undefined } }
  }
  return refused(failure('notFound', 'That worktree is no longer there. Load the list again.'))
}

const findWorktree = (ref: WorktreeRef) =>
  ref.type === 'thread'
    ? Promise.resolve(ownWorktree(threadHere(ref.threadId), ref.threadId))
    : listedWorktree(ref.projectId, ref.worktreeId)

const list = async ({ projectId, withSize }: CommandOf<'listWorktrees'>): Promise<Outcome> => {
  const project = projectId === undefined ? null : projectOf(projectId)
  if (project === undefined) return noProject(projectId ?? '')
  const projects = project ? [project] : localProjects(useWorkspace.getState().projects)
  const listed = await listWorktrees(projects, locationNow(), withSize === true)
  const threads = threadsNow()
  const hidden = new Set(unusedTargets(threads))
  const worktrees = await Promise.all(
    listed
      .filter(({ entry }) => !hidden.has(entry.path))
      .map(async (item) => {
        const id = await fingerprintOf(item.entry.path)
        return toWorktreeView(item, { id, threads, isKept: isWorktreePinned(item.entry.path) })
      })
  )
  return ok({
    type: 'listWorktrees',
    worktrees,
    removed: toRemovedViews(threads.filter(isLocal), new Set(projects.map((candidate) => candidate.id)))
  })
}

type Asked = { ok: true; found: Found; facts: RemovalFacts } | { ok: false; refusal: Outcome }

const askRemoval = async (ref: WorktreeRef): Promise<Asked> => {
  const lookup = await findWorktree(ref)
  if (!lookup.ok) return lookup
  const { found } = lookup
  const { project, path, target, base, branch, unpushed, owner } = found
  const state = await readWorktreeState(project.path, path, base)
  if (state === null && path !== null) return { ok: false, refusal: cannotRead() }
  const threads = target === null ? found.threads : threadsOn(threadsNow(), target)
  const running = owner && runningProblem(owner)
  if (running) return { ok: false, refusal: failure('invalidState', running) }
  const block = ref.type === 'listed' ? removalBlock(threads) : null
  if (block !== null) return { ok: false, refusal: failure('invalidState', block) }
  return { ok: true, found, facts: { path, branch, state, unpushed, threads } }
}

const looks = lookShelf()

const refKey = (ref: WorktreeRef) =>
  ref.type === 'thread' ? `thread ${ref.threadId}` : `listed ${ref.projectId} ${ref.worktreeId}`

const removalKey = (facts: RemovalFacts) =>
  JSON.stringify([facts.path, facts.state, facts.threads.map((thread) => thread.id), removalLook(facts)])

const showRemoval = (ref: WorktreeRef, facts: RemovalFacts) => ({
  id: looks.put(`remove ${refKey(ref)}`, removalKey(facts)),
  ...removalLook(facts)
})

const remove = async ({ worktree: ref, lookId }: CommandOf<'removeWorktree'>): Promise<Outcome> => {
  const asked = await askRemoval(ref)
  if (!asked.ok) return asked.refusal
  const { found, facts } = asked
  if (looks.find(lookId, `remove ${refKey(ref)}`) !== removalKey(facts)) {
    return ok({ type: 'removeWorktree', done: false, look: showRemoval(ref, facts), branchDeleted: false })
  }
  const force = (facts.state?.uncommitted ?? 0) > 0
  const { project, path, branch, owner } = found
  let branchDeleted = false
  if (owner) {
    const problem = await removeThreadWorktree(owner.id, {
      force,
      onRemoved: (deleted) => {
        branchDeleted = deleted
      }
    })
    if (problem !== null) return failure('invalidState', problem)
  } else if (path !== null) {
    try {
      const removed = await removeThreadlessWorktree(project, { path, branch }, force)
      branchDeleted = removed.branchDeleted
    } catch (error) {
      return failure('invalidState', errorText(error))
    }
  }
  return ok({ type: 'removeWorktree', done: true, look: null, branchDeleted })
}

const askMerge = async (threadId: string) => {
  const lookup = ownWorktree(threadHere(threadId), threadId)
  if (!lookup.ok) return lookup
  const { project, path, owner, threads } = lookup.found
  if (!owner?.worktree || path === null) {
    return { ok: false as const, refusal: failure('invalidState', 'Its worktree is not made yet.') }
  }
  const running = runningProblem(owner)
  if (running !== null) return { ok: false as const, refusal: failure('invalidState', running) }
  const { worktree, title } = owner
  const state = await readWorktreeState(project.path, path, worktree.base)
  if (state === null) return { ok: false as const, refusal: cannotRead() }
  const look = mergeLook({ worktree, title, state, threads: threads.length })
  return { ok: true as const, look, key: JSON.stringify([path, state, look]) }
}

type AskedMerge = Extract<Awaited<ReturnType<typeof askMerge>>, { ok: true }>

const showMerge = (threadId: string, { look, key }: AskedMerge) => ({
  id: looks.put(`merge ${threadId}`, key),
  ...look
})

const merge = async (command: CommandOf<'mergeWorktree'>): Promise<Outcome> => {
  const { threadId, lookId, squash, removeWorktree, deleteBranch } = command
  if (deleteBranch && !removeWorktree) {
    return failure('badRequest', 'The branch can only be deleted together with the worktree.')
  }
  const asked = await askMerge(threadId)
  if (!asked.ok) return asked.refusal
  if (looks.find(lookId, `merge ${threadId}`) !== asked.key) {
    return ok({
      type: 'mergeWorktree',
      done: false,
      look: showMerge(threadId, asked),
      commit: null,
      removed: false,
      problem: null
    })
  }
  let commit: string
  try {
    const result = await mergeThreadWorktree(threadId, squash)
    if (result === null) return failure('invalidState', 'An agent works in this worktree. Stop it first.')
    commit = result.commit
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
  const problem = removeWorktree
    ? await removeThreadWorktree(threadId, { force: false, keepBranch: !deleteBranch })
    : null
  return ok({
    type: 'mergeWorktree',
    done: true,
    look: null,
    commit,
    removed: removeWorktree && problem === null,
    problem
  })
}

const intoParent = async (threadId: string): Promise<Outcome> => {
  if (!threadHere(threadId)) return noThread(threadId)
  try {
    const result = await mergeFilesIntoParent(threadId)
    switch (result.kind) {
      case 'running':
        return failure('invalidState', parentMergeBusyText())
      case 'gone':
        return failure('invalidState', 'Its worktree or the thread above it is gone.')
      case 'merged':
        return ok({ type: 'mergeIntoParent', files: result.files })
    }
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}

const keep = async ({ worktree: ref, keep: isKept }: CommandOf<'keepWorktree'>): Promise<Outcome> => {
  const lookup = await findWorktree(ref)
  if (!lookup.ok) return lookup.refusal
  const { owner, project } = lookup.found
  const worktree = owner?.worktree
  if (!isMade(worktree)) return failure('invalidState', 'Only a worktree that a thread works in can be kept.')
  const { pinWorktree, unpinWorktree } = useRail.getState()
  if (isKept !== isWorktreePinned(worktreeTarget(worktree) ?? worktree.path)) {
    ;(isKept ? pinWorktree : unpinWorktree)(project.id, worktree)
  }
  return ok({ type: 'keepWorktree' })
}

const bringBack = async (threadId: string): Promise<Outcome> => {
  const thread = threadHere(threadId)
  if (!thread) return noThread(threadId)
  const project = localProjectOf(thread)
  if (!thread.removedWorktree || !project) return failure('invalidState', 'This thread has no worktree to bring back.')
  if (isRunning(thread)) return failure('invalidState', 'Stop the agent first.')
  try {
    const { notice } = await bringBackWorktree(thread.id, project, thread.removedWorktree)
    return ok({ type: 'bringBackWorktree', notice })
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}

export const handleWorktreeCommand = async (command: WorktreeCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'listWorktrees':
      return list(command)
    case 'previewWorktreeRemoval': {
      const asked = await askRemoval(command.worktree)
      return asked.ok
        ? ok({ type: 'previewWorktreeRemoval', look: showRemoval(command.worktree, asked.facts) })
        : asked.refusal
    }
    case 'removeWorktree':
      return remove(command)
    case 'previewWorktreeMerge': {
      const asked = await askMerge(command.threadId)
      return asked.ok ? ok({ type: 'previewWorktreeMerge', look: showMerge(command.threadId, asked) }) : asked.refusal
    }
    case 'mergeWorktree':
      return merge(command)
    case 'mergeIntoParent':
      return intoParent(command.threadId)
    case 'keepWorktree':
      return keep(command)
    case 'bringBackWorktree':
      return bringBack(command.threadId)
  }
}

const remoteIdOf = (kind: 'threads' | 'projects', id: string) => {
  const found = useWorkspace.getState()[kind].find((candidate) => candidate.id === id)
  return found?.environmentId === undefined ? null : parseRemoteKey(found.id)
}

const remoteRef = (ref: WorktreeRef): { environmentId: string; ref: WorktreeRef } | null => {
  if (ref.type === 'thread') {
    const key = remoteIdOf('threads', ref.threadId)
    return key && { environmentId: key.environmentId, ref: { type: 'thread', threadId: key.id } }
  }
  const key = remoteIdOf('projects', ref.projectId)
  return key && { environmentId: key.environmentId, ref: { ...ref, projectId: key.id } }
}

// Null for what is on this computer.
export const relayWorktreeCommand = async (command: WorktreeCommand): Promise<Outcome | null> => {
  switch (command.type) {
    case 'previewWorktreeRemoval':
    case 'removeWorktree':
    case 'keepWorktree': {
      const target = remoteRef(command.worktree)
      return target && relayToEnvironment(target.environmentId, { ...command, worktree: target.ref })
    }
    case 'previewWorktreeMerge':
    case 'mergeWorktree':
    case 'mergeIntoParent':
    case 'bringBackWorktree': {
      const key = remoteIdOf('threads', command.threadId)
      return key && relayToEnvironment(key.environmentId, { ...command, threadId: key.id })
    }
    case 'listWorktrees': {
      const key = command.projectId === undefined ? null : remoteIdOf('projects', command.projectId)
      if (!key) return null
      const outcome = await relayToEnvironment(key.environmentId, { ...command, projectId: key.id })
      if (outcome.status !== 'ok' || outcome.result.type !== 'listWorktrees') return outcome
      const here = (id: string) => remoteKey(key.environmentId, id)
      const named = <T extends Pick<WorktreeView, 'projectId' | 'threads'>>(view: T): T => ({
        ...view,
        projectId: here(view.projectId),
        threads: view.threads.map((thread) => ({ ...thread, threadId: here(thread.threadId) }))
      })
      return ok({
        type: 'listWorktrees',
        worktrees: outcome.result.worktrees.map((view) => ({
          ...named(view),
          mergeThreadId: view.mergeThreadId === null ? null : here(view.mergeThreadId)
        })),
        removed: outcome.result.removed.map(named)
      })
    }
  }
}
