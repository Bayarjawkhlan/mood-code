import { t } from '@lingui/core/macro'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { editorFocus } from '@/features/editor/utils'
import { isInside, relativeTo } from '@/features/files/paths'
import { useIssues } from '@/features/issues/store'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { startDraft } from '@/features/sidebar/utils'
import { commandInput, commandTabKey, newTerminal, sendToPane } from '@/features/terminal/utils'
import { projectThreadChoice, startThread, submitPrompt, threadRootIn } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import { fillPlaceholders, hasPlaceholders, moveSavedPrompt } from './library'
import type { PlaceholderValues, SavedPrompt, SavedPromptDraft } from './types'

const setSavedPrompts = (change: (prompts: Array<SavedPrompt>) => Array<SavedPrompt>) => {
  const { savedPrompts, update } = useSettings.getState()
  update({ savedPrompts: change(savedPrompts) })
}

export const saveSavedPrompt = (id: string | null, draft: SavedPromptDraft) =>
  setSavedPrompts((prompts) =>
    id === null
      ? [...prompts, { ...draft, id: newId() }]
      : prompts.map((prompt) => (prompt.id === id ? { ...prompt, ...draft } : prompt))
  )

export const deleteSavedPrompt = (prompt: SavedPrompt) => {
  const before = useSettings.getState().savedPrompts
  setSavedPrompts((prompts) => prompts.filter((item) => item.id !== prompt.id))
  const { name } = prompt
  toast(t`Deleted ${name}`, {
    className: 'pointer-events-auto',
    action: { label: t`Undo`, onClick: () => setSavedPrompts(() => before) }
  })
}

export const moveSavedPromptBy = (id: string, offset: -1 | 1) =>
  setSavedPrompts((prompts) => moveSavedPrompt(prompts, id, offset))

export const placeholderValues = (root: string | null): PlaceholderValues => {
  const focus = editorFocus()
  if (!focus) return { selection: null, file: null }
  const file = root !== null && isInside(root, focus.path) ? relativeTo(root, focus.path) : focus.path
  return { selection: focus.selection === '' ? null : focus.selection, file }
}

const findProject = (projectId: string | null) =>
  projectId === null ? null : (useWorkspace.getState().projects.find((project) => project.id === projectId) ?? null)

const refuseUnfilled = (prompt: SavedPrompt) => {
  const { name } = prompt
  toast.error(t`${name} uses the editor’s file or selection. Open a file, or select text in it, first.`)
}

export const runSavedPrompt = (prompt: SavedPrompt, navigate: ReturnType<typeof useNavigate>) => {
  const { threads, projects, viewingThreadId, activeProjectKey } = useWorkspace.getState()
  const thread = threads.find((item) => item.id === viewingThreadId)
  if (thread) {
    const text = fillPlaceholders(prompt.text, placeholderValues(threadRootIn(projects, thread)))
    if (hasPlaceholders(text)) return refuseUnfilled(prompt)
    submitPrompt(thread.id, { text, images: [], attachments: [] })
    return
  }
  const project = findProject(prompt.projectId ?? activeProjectKey)
  const text = fillPlaceholders(prompt.text, placeholderValues(project?.path ?? null))
  if (hasPlaceholders(text)) return refuseUnfilled(prompt)
  // A thread on another computer starts from the new thread page, which knows that computer's models.
  if (project?.environmentId !== undefined) {
    startDraft(project.id, navigate)
    useIssues.getState().setDraftPrompt({ projectId: project.id, text })
    return
  }
  const started = startThread(project?.id ?? null, projectThreadChoice(project, Date.now()), {
    text,
    images: [],
    attachments: []
  })
  void navigate({ to: '/threads/$threadId', params: { threadId: started.id } })
}

const commandText = (prompt: SavedPrompt, root: string | null) => {
  const text = fillPlaceholders(prompt.text, placeholderValues(root))
  if (!hasPlaceholders(text)) return text
  refuseUnfilled(prompt)
  return null
}

export const runSavedCommand = (prompt: SavedPrompt) => {
  const key = prompt.projectId ?? commandTabKey()
  const root = findProject(key)?.path ?? key
  const command = commandText(prompt, root)
  if (command === null) return
  newTerminal(root, key, { command, title: prompt.name })
  useLayout.getState().setTerminalOpen(true)
}

export const runSavedCommandIn = (paneId: string, prompt: SavedPrompt, root: string | null) => {
  const command = commandText(prompt, root)
  if (command !== null) sendToPane(paneId, commandInput(command))
}
