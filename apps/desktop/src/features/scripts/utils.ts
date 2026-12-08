import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useLayout } from '@/features/shell/store'
import { RESERVED_COMBOS } from '@/features/shortcuts/constants'
import { useShortcuts } from '@/features/shortcuts/store'
import type { Command, KeyCombo } from '@/features/shortcuts/types'
import { formatCombo, isTypingSafe, keysOf, parseCombo } from '@/features/shortcuts/utils'
import { useTerminals } from '@/features/terminal/store'
import { commandInput, openCommandTab, removePane, replaceTabShell, sendToPane } from '@/features/terminal/utils'
import type { PaneActivity } from '@/features/terminal/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import { SCRIPT_COMMAND_PREFIX, SCRIPT_ICONS, STOP_GRACE_MS } from './constants'
import { useScripts } from './store'
import type { ProjectScript, ScriptDraft, ScriptIconId, ScriptRun } from './types'

const SCRIPT_ICON_IDS: ReadonlyArray<string> = SCRIPT_ICONS.map((icon) => icon.id)

export const scriptIcon = (id: ScriptIconId) => (SCRIPT_ICONS.find((icon) => icon.id === id) ?? SCRIPT_ICONS[0]).icon

export const parseScript = (raw: unknown): ProjectScript | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, name, icon, command, shortcut } = raw as Record<string, unknown>
  if (typeof id !== 'string' || typeof name !== 'string' || typeof command !== 'string') return null
  return {
    id,
    name,
    icon: typeof icon === 'string' && SCRIPT_ICON_IDS.includes(icon) ? (icon as ScriptIconId) : 'play',
    command,
    shortcut: parseCombo(shortcut)
  }
}

const findProject = (projectId: string) => useWorkspace.getState().projects.find((project) => project.id === projectId)

const setScripts = (projectId: string, change: (scripts: Array<ProjectScript>) => Array<ProjectScript>) => {
  const project = findProject(projectId)
  if (project) useWorkspace.getState().updateProject(project.id, { scripts: change(project.scripts ?? []) })
}

export const saveScript = (projectId: string, scriptId: string | null, draft: ScriptDraft) =>
  setScripts(projectId, (scripts) =>
    scriptId === null
      ? [...scripts, { ...draft, id: newId() }]
      : scripts.map((script) => (script.id === scriptId ? { ...script, ...draft } : script))
  )

export const deleteScript = (projectId: string, script: ProjectScript) => {
  const before = findProject(projectId)?.scripts ?? []
  setScripts(projectId, (scripts) => scripts.filter((item) => item.id !== script.id))
  const { name } = script
  toast(t`Deleted ${name}`, {
    className: 'pointer-events-auto',
    action: { label: t`Undo`, onClick: () => setScripts(projectId, () => before) }
  })
}

const idleWaiters = new Map<string, (isIdle: boolean) => void>()

// A newer wait on the same shell settles the older one as idle, so a stop never kills a shell a restart now owns.
const waitForIdle = (paneId: string) =>
  new Promise<boolean>((resolve) => {
    idleWaiters.get(paneId)?.(true)
    const finish = (isIdle: boolean) => {
      clearTimeout(timer)
      if (idleWaiters.get(paneId) === finish) idleWaiters.delete(paneId)
      resolve(isIdle)
    }
    const timer = setTimeout(() => finish(false), STOP_GRACE_MS)
    idleWaiters.set(paneId, finish)
  })

const activityHandler = (scriptId: string) => (activity: PaneActivity, paneId: string) => {
  const scripts = useScripts.getState()
  switch (activity) {
    case 'running':
      if (scripts.runs[scriptId]?.status !== 'stopping') scripts.setStatus(scriptId, paneId, 'running')
      return
    case 'idle':
      scripts.setStatus(scriptId, paneId, 'idle')
      idleWaiters.get(paneId)?.(true)
      return
    case 'exited':
      scripts.endRun(scriptId, paneId)
      idleWaiters.get(paneId)?.(true)
      return
  }
}

const isCurrentRun = (scriptId: string, run: ScriptRun) => useScripts.getState().runs[scriptId]?.paneId === run.paneId

const restartScript = async (project: Project, script: ProjectScript, run: ScriptRun) => {
  useScripts.getState().setStatus(script.id, run.paneId, 'stopping')
  sendToPane(run.paneId, '\x03')
  const isIdle = await waitForIdle(run.paneId)
  if (!isCurrentRun(script.id, run)) return
  if (isIdle) {
    sendToPane(run.paneId, commandInput(script.command))
    useScripts.getState().setStatus(script.id, run.paneId, 'running')
    return
  }
  const input = commandInput(script.command)
  const paneId = replaceTabShell(run.tabId, run.paneId, project.path, input, activityHandler(script.id))
  useScripts.getState().setRun(script.id, { tabId: run.tabId, paneId, status: 'running' })
}

export const runScript = (project: Project, script: ProjectScript) => {
  const run = useScripts.getState().runs[script.id]
  if (run && useTerminals.getState().tabs.some((tab) => tab.id === run.tabId)) {
    useTerminals.getState().revealTab(run.tabId)
    if (run.status === 'idle') {
      sendToPane(run.paneId, commandInput(script.command))
      useScripts.getState().setStatus(script.id, run.paneId, 'running')
    } else {
      void restartScript(project, script, run)
    }
  } else {
    const { tabId, paneId } = openCommandTab(
      script.name,
      project.path,
      project.id,
      commandInput(script.command),
      activityHandler(script.id)
    )
    useScripts.getState().setRun(script.id, { tabId, paneId, status: 'running' })
  }
  useLayout.getState().setTerminalOpen(true)
}

export const stopScript = async (scriptId: string) => {
  const run = useScripts.getState().runs[scriptId]
  if (!run || run.status === 'stopping') return
  useScripts.getState().setStatus(scriptId, run.paneId, 'stopping')
  sendToPane(run.paneId, '\x03')
  const isIdle = await waitForIdle(run.paneId)
  if (!isIdle && isCurrentRun(scriptId, run)) removePane(run.paneId)
}

export const scriptCommandId = (scriptId: string) => `${SCRIPT_COMMAND_PREFIX}${scriptId}`

export const shortcutProblem = (combo: KeyCombo, projectId: string, scriptId: string | null) => {
  const keys = formatCombo(combo)
  const reserved = RESERVED_COMBOS[combo]
  if (reserved) {
    const action = translate(reserved)
    return t`${keys} is ${action} on macOS. Pick another combination.`
  }
  if (!isTypingSafe(combo)) return t`${keys} would fire while you type. Add ⌘, ⌃ or ⌥.`
  const { commands, overrides } = useShortcuts.getState()
  const other = Object.values(commands).find(
    (command) => !command.id.startsWith(SCRIPT_COMMAND_PREFIX) && keysOf(command, overrides) === combo
  )
  if (other) {
    const otherTitle = translate(other.title)
    return t`${keys} is already the shortcut for ${otherTitle}.`
  }
  const sibling = findProject(projectId)?.scripts?.find((script) => script.id !== scriptId && script.shortcut === combo)
  if (!sibling) return null
  const { name } = sibling
  return t`${keys} already runs ${name}.`
}

let synced: { projectId: string | null; scripts: Array<ProjectScript> | undefined } = {
  projectId: null,
  scripts: undefined
}

// Only the active project's scripts are registered, so a shortcut runs the script of the project in front.
const syncScriptCommands = () => {
  const { projects, activeProjectKey } = useWorkspace.getState()
  const project = projects.find((item) => item.id === activeProjectKey) ?? null
  if (synced.projectId === (project?.id ?? null) && synced.scripts === project?.scripts) return
  const shortcuts = useShortcuts.getState()
  const previous = synced.scripts?.map((script) => scriptCommandId(script.id)) ?? []
  synced = { projectId: project?.id ?? null, scripts: project?.scripts }
  if (previous.length > 0) shortcuts.unregister(previous)
  if (!project?.scripts?.length) return
  const commands = project.scripts.map((script): Command => {
    const { name } = script
    return {
      id: scriptCommandId(script.id),
      title: t`Run ${name}`,
      category: 'Scripts',
      defaultKeys: script.shortcut,
      when: 'always',
      rebindable: false,
      clearKeys: () =>
        setScripts(project.id, (scripts) =>
          scripts.map((item) => (item.id === script.id ? { ...item, shortcut: null } : item))
        ),
      run: () => runScript(project, script)
    }
  })
  shortcuts.register(commands)
}

syncScriptCommands()
useWorkspace.subscribe((state, previous) => {
  if (state.projects !== previous.projects || state.activeProjectKey !== previous.activeProjectKey) {
    syncScriptCommands()
  }
})
