import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { baseName } from '@/features/files/paths'
import { loadSkills, skillProjects } from '@/features/skills/utils'
import { ipc } from '@/lib/ipc'
import type { HubAgentId, HubSection, McpServer, ProblemKind, WriteOutcome } from '@/lib/ipc'
import { isDirty, useHub } from './store'
import type { SectionId } from './types'

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const FILE_SECTIONS: ReadonlyArray<HubSection> = ['instructions', 'hooks', 'configs']

const loadAgents = async () => {
  try {
    useHub.getState().setAgents(await ipc.hubAgents())
  } catch (error) {
    console.error('Could not list the agents', error)
  }
}

export const loadSync = async () => {
  useHub.getState().setChecking(true)
  try {
    useHub.getState().setSync(await ipc.hubSyncCheck())
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Agent Sync could not check your agents: ${reason}`)
  } finally {
    useHub.getState().setChecking(false)
  }
}

const loadFiles = async (section: HubSection) => {
  try {
    useHub.getState().setGroups(section, await ipc.hubFiles(section, skillProjects()))
  } catch (error) {
    console.error('Could not list the agent files', error)
  }
}

const loadMcp = async () => {
  try {
    useHub.getState().setMcp(await ipc.hubMcpList())
  } catch (error) {
    console.error('Could not list the MCP servers', error)
  }
}

export const loadEverything = async () => {
  await Promise.all([loadAgents(), loadSync(), loadMcp(), ...FILE_SECTIONS.map(loadFiles)])
}

// Runs `next` now, or after Save or Discard when the open file has edits.
export const guardLeave = (next: () => void) => {
  if (isDirty(useHub.getState())) useHub.getState().setLeaving(next)
  else next()
}

const readInto = async (path: string) => {
  const read = await ipc.hubRead(path)
  const revision = (useHub.getState().open?.revision ?? 0) + 1
  useHub.getState().setOpen({ ...read, revision })
}

const loadHubFile = async (path: string) => {
  try {
    await readInto(path)
  } catch (error) {
    const name = baseName(path)
    const reason = errorText(error)
    toast.error(t`Could not open ${name}: ${reason}`)
  }
}

export const openHubFile = (path: string) => {
  if (useHub.getState().open?.path === path) return
  guardLeave(() => void loadHubFile(path))
}

export const openSection = (section: SectionId) =>
  guardLeave(() => {
    useHub.getState().setOpen(null)
    useHub.getState().setSection(section)
  })

const refreshAfterWrite = () => {
  void loadSync()
  void loadMcp()
  for (const section of FILE_SECTIONS) void loadFiles(section)
}

const undoSave = async (path: string, backup: string) => {
  const name = baseName(path)
  try {
    const outcome = await ipc.hubRestore(path, backup)
    if (outcome.type !== 'saved') throw new Error(t`It changed again on disk.`)
    if (useHub.getState().open?.path === path) await readInto(path)
    refreshAfterWrite()
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not undo the save of ${name}: ${reason}`)
  }
}

const reportOutcome = (path: string, text: string, outcome: WriteOutcome) => {
  const state = useHub.getState()
  const name = baseName(path)
  switch (outcome.type) {
    case 'saved': {
      const { open } = state
      if (open?.path === path) {
        const draft = state.draft
        state.setOpen({ ...open, text, version: outcome.version, exists: true })
        state.setDraft(draft)
      }
      const { backup } = outcome
      toast.success(t`Saved ${name}`, {
        description: backup === null ? undefined : t`The previous version is kept as a backup.`,
        action: backup === null ? undefined : { label: t`Undo`, onClick: () => void undoSave(path, backup) }
      })
      refreshAfterWrite()
      return true
    }
    case 'conflict':
      state.setDiskVersion(outcome.version)
      toast.error(t`${name} changed on disk`, { description: t`Reload it, or keep your text and save again.` })
      return false
    case 'invalid': {
      state.setInvalid({ message: outcome.message, line: outcome.line })
      const line = outcome.line
      toast.error(line === null ? t`${name} was not saved` : t`${name} was not saved: line ${line} does not parse`, {
        description: outcome.message
      })
      return false
    }
  }
}

export const saveHubFile = async () => {
  const state = useHub.getState()
  const { open, draft } = state
  if (!open || state.isSaving || state.diskVersion !== null) return false
  if (draft === open.text && open.exists) return true
  state.setSaving(true)
  state.setInvalid(null)
  try {
    const outcome = await ipc.hubWrite(open.path, draft, open.version)
    return reportOutcome(open.path, draft, outcome)
  } catch (error) {
    const name = baseName(open.path)
    const reason = errorText(error)
    toast.error(t`Could not save ${name}: ${reason}`)
    return false
  } finally {
    useHub.getState().setSaving(false)
  }
}

export const reloadHubFile = async () => {
  const { open } = useHub.getState()
  if (open) await loadHubFile(open.path)
}

export const keepMine = () => {
  const state = useHub.getState()
  const { open, diskVersion } = state
  if (!open || diskVersion === null) return
  const draft = state.draft
  state.setOpen({ ...open, version: diskVersion })
  state.setDraft(draft)
}

// A clean file reloads quietly; an edited one gets the Reload / Keep mine bar.
const checkOpenFile = async () => {
  const { open } = useHub.getState()
  if (!open) return
  let version: string
  try {
    version = await ipc.hubVersion(open.path)
  } catch {
    return
  }
  const state = useHub.getState()
  if (state.open?.path !== open.path || version === state.open.version) return
  if (isDirty(state)) {
    state.setDiskVersion(version)
  } else {
    await readInto(open.path)
  }
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null

const handleChanged = (paths: ReadonlyArray<string>) => {
  const { open } = useHub.getState()
  if (open && paths.includes(open.path)) void checkOpenFile()
  if (refreshTimer !== null) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void loadEverything()
  }, 200)
}

export const watchHub = () => {
  let isCancelled = false
  let stopListening: (() => void) | null = null
  ipc
    .onHubChanged(handleChanged)
    .then((unlisten) => {
      if (isCancelled) unlisten()
      else stopListening = unlisten
    })
    .catch((error: unknown) => console.error('Could not listen for agent file changes', error))
  ipc.hubWatch().catch((error: unknown) => console.error('Could not watch the agent files', error))
  const handleFocus = () => void checkOpenFile()
  window.addEventListener('focus', handleFocus)
  void loadEverything()
  return () => {
    isCancelled = true
    stopListening?.()
    window.removeEventListener('focus', handleFocus)
    ipc.hubUnwatch().catch((error: unknown) => console.error('Could not stop watching the agent files', error))
  }
}

export const reviewProblems = async (kinds: ReadonlyArray<ProblemKind>) => {
  try {
    useHub.getState().setPlan(await ipc.hubSyncPlan([...kinds]))
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not prepare the fix: ${reason}`)
  }
}

export const reviewServer = async (server: McpServer, agents: ReadonlyArray<HubAgentId>) => {
  try {
    useHub.getState().setPlan(await ipc.hubMcpPlan(server, [...agents]))
    return true
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not prepare the change: ${reason}`)
    return false
  }
}

export const approvePlan = async () => {
  const { plan } = useHub.getState()
  if (!plan) return
  try {
    const results = await ipc.hubSyncApply(plan.id)
    const failed = results.filter((result) => result.error !== null)
    const done = results.length - failed.length
    if (failed.length === 0) {
      toast.success(plural(done, { one: 'Made # change', other: 'Made # changes' }))
    } else {
      const first = failed[0]
      const name = first ? baseName(first.path) : ''
      const reason = first?.error ?? ''
      toast.error(plural(failed.length, { one: '# change failed', other: '# changes failed' }), {
        description: `${name}: ${reason}`
      })
    }
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not apply the changes: ${reason}`)
  } finally {
    useHub.getState().setPlan(null)
    const { open } = useHub.getState()
    if (open) void checkOpenFile()
    void loadSkills()
    refreshAfterWrite()
  }
}

export const discardPlan = () => useHub.getState().setPlan(null)

export const createSkill = async (name: string) => {
  try {
    const file = await ipc.hubSkillCreate(name)
    await loadSkills()
    void loadSync()
    await loadHubFile(file)
    return true
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not create the skill: ${reason}`)
    return false
  }
}

export const createHubFile = async (path: string, text: string) => {
  const name = baseName(path)
  try {
    const outcome = await ipc.hubWrite(path, text, 'missing')
    if (outcome.type !== 'saved') {
      toast.error(t`${name} already exists`)
      return
    }
    refreshAfterWrite()
    guardLeave(() => void loadHubFile(path))
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not create ${name}: ${reason}`)
  }
}
