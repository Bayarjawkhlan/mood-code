import { plural, t } from '@lingui/core/macro'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useEditor } from '@/features/editor/store'
import { openPage } from '@/features/shell/utils'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { Skill, SkillProjectRef, SkillSource } from '@/lib/ipc'
import { useSkills } from './store'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const skillProjects = (): Array<SkillProjectRef> =>
  localProjects(useWorkspace.getState().projects)
    .filter((project) => project.archived !== true)
    .map(({ id, name, path }) => ({ id, name, path }))

let isRunning = false
let isQueued = false

// A scan asked for while one runs is folded into one more scan after it.
export const loadSkills = async (): Promise<void> => {
  if (isRunning) {
    isQueued = true
    return
  }
  isRunning = true
  useSkills.getState().setScanning(true)
  try {
    useSkills.getState().setScan(await ipc.skillsScan(skillProjects()))
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not read your skills: ${reason}`)
  } finally {
    isRunning = false
    useSkills.getState().setScanning(false)
  }
  if (isQueued) {
    isQueued = false
    await loadSkills()
  }
}

export const sourceName = (source: SkillSource) => {
  switch (source.type) {
    case 'home':
      return t`Home`
    case 'project':
      return source.projectName
    case 'plugin':
      return source.pluginName
  }
}

export const deleteSkill = async (skill: Skill) => {
  const { name } = skill
  useSkills.getState().openSkill(null)
  try {
    const { undoId } = await ipc.skillsDelete(skill.dir, skill.links)
    await loadSkills()
    toast(t`Moved ${name} to the Trash`, {
      action:
        undoId === null
          ? undefined
          : {
              label: t`Undo`,
              onClick: () =>
                void ipc
                  .skillsUndoDelete(undoId)
                  .then(() => loadSkills())
                  .catch((error: unknown) => {
                    const reason = errorText(error)
                    toast.error(t`Could not undo: ${reason}`)
                  })
            }
    })
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not delete ${name}: ${reason}`)
  }
}

export const openSkillInEditor = (skill: Skill, navigate: ReturnType<typeof useNavigate>) => {
  useSkills.getState().openSkill(null)
  openPage('workspace', navigate)
  useEditor.getState().openFile(skill.file)
}

export const installSkills = async (
  inspectionId: string,
  keys: Array<string>,
  project: SkillProjectRef | null,
  replace: boolean
) => {
  const installed = await ipc.skillsInstall(inspectionId, keys, project?.path ?? null, replace)
  const count = installed.length
  const target = project?.name ?? t`Home`
  const where = project ? `${project.path}/.agents/skills` : '~/.agents/skills'
  toast.success(plural(count, { one: `Installed # skill to ${target}`, other: `Installed # skills to ${target}` }), {
    description: t`Files are in ${where}.`
  })
  await loadSkills()
}

export const watchSkills = () => {
  let isCancelled = false
  let stopListening: (() => void) | null = null
  ipc
    .onSkillsChanged(() => void loadSkills())
    .then((unlisten) => {
      if (isCancelled) unlisten()
      else stopListening = unlisten
    })
    .catch((error: unknown) => console.error('Could not listen for skill changes', error))
  void loadSkills()
  return () => {
    isCancelled = true
    stopListening?.()
    ipc.skillsUnwatch().catch((error: unknown) => console.error('Could not stop watching skills', error))
  }
}

const isFindKey = (event: KeyboardEvent) =>
  event.code === 'KeyF' && event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey

// ⌘F belongs to the editor's find elsewhere; on the Skills page it focuses the search, unless a dialog is open.
export const watchFindKey = (input: () => HTMLInputElement | null) => {
  const handleKeyDown = (event: KeyboardEvent) => {
    const { openSkillId, isInstallOpen } = useSkills.getState()
    if (!isFindKey(event) || openSkillId !== null || isInstallOpen) return
    event.preventDefault()
    input()?.focus()
    input()?.select()
  }
  window.addEventListener('keydown', handleKeyDown)
  return () => window.removeEventListener('keydown', handleKeyDown)
}
