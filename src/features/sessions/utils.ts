import { toast } from 'sonner'

import { useSettings } from '@/features/settings/store'
import { newId, useWorkspace } from '@/features/workspace/store'
import { titleFromPrompt } from '@/features/workspace/utils'
import type { Project, Session, TurnStatus } from '@/features/workspace/types'
import { type AgentEvent, type AgentKind, ipc } from '@/lib/ipc'

const applyEvent = (sessionId: string, event: AgentEvent) => {
  const workspace = useWorkspace.getState()
  switch (event.type) {
    case 'started':
      workspace.updateSession(sessionId, { externalId: event.sessionId })
      return
    case 'text':
      if (event.text.trim()) workspace.appendItem(sessionId, { id: newId(), kind: 'assistant', text: event.text })
      return
    case 'tool':
      workspace.appendItem(sessionId, {
        id: newId(),
        kind: 'tool',
        name: event.name,
        detail: event.detail,
        output: null,
        isError: false
      })
      return
    case 'toolResult':
      workspace.patchLastTool(sessionId, event.output, event.isError)
      return
    case 'notice':
      workspace.appendItem(sessionId, { id: newId(), kind: 'notice', text: event.message, tone: 'info' })
      return
    case 'error':
      workspace.appendItem(sessionId, { id: newId(), kind: 'notice', text: event.message, tone: 'error' })
      return
    case 'done':
      if (event.costUsd !== null) {
        workspace.appendItem(sessionId, {
          id: newId(),
          kind: 'notice',
          text: `Done · $${event.costUsd.toFixed(4)}`,
          tone: 'info'
        })
      }
      return
  }
}

const stoppedRuns = new Set<string>()

const turnStatus = (event: AgentEvent): TurnStatus | null => {
  if (event.type === 'error') return 'failed'
  if (event.type === 'done' && !event.ok) return 'failed'
  return null
}

const resolveCwd = async (session: Session, project: Project | null) => {
  if (project) return project.path
  if (session.scratchPath) return session.scratchPath
  const scratchPath = await ipc.scratchDir(session.id)
  useWorkspace.getState().updateSession(session.id, { scratchPath })
  return scratchPath
}

export const sendPrompt = async (sessionId: string, prompt: string) => {
  const workspace = useWorkspace.getState()
  const settings = useSettings.getState()
  const session = workspace.sessions.find((candidate) => candidate.id === sessionId)
  if (!session || workspace.runningRuns[sessionId]) return
  const project = workspace.projects.find((candidate) => candidate.id === session.projectId) ?? null
  if (session.projectId !== null && !project) {
    toast.error('This session’s project was removed.')
    return
  }

  if (session.items.length === 0) workspace.updateSession(sessionId, { title: titleFromPrompt(prompt) })
  workspace.appendItem(sessionId, { id: newId(), kind: 'user', text: prompt })

  const runId = newId()
  const startedAt = Date.now()
  const model = session.agent === 'claude' ? settings.claudeModel : settings.codexModel
  let status: TurnStatus = 'done'
  workspace.setRunning(sessionId, runId)
  workspace.updateSession(sessionId, { turnStartedAt: startedAt })
  try {
    await ipc.agentRun(
      {
        runId,
        agent: session.agent,
        cwd: await resolveCwd(session, project),
        prompt,
        resumeId: session.externalId,
        model: model.trim() || null,
        access: settings.access
      },
      (event) => {
        status = turnStatus(event) ?? status
        applyEvent(sessionId, event)
      }
    )
  } catch (error) {
    status = 'failed'
    const message = String(error)
    workspace.appendItem(sessionId, { id: newId(), kind: 'notice', text: message, tone: 'error' })
    toast.error(message)
  } finally {
    const endedAt = Date.now()
    const current = useWorkspace.getState()
    current.updateSession(sessionId, {
      turnStartedAt: null,
      lastTurnEndedAt: endedAt,
      lastTurnDurationMs: endedAt - startedAt,
      lastTurnStatus: stoppedRuns.delete(runId) ? 'stopped' : status
    })
    current.setRunning(sessionId, null)
  }
}

export const startSession = (projectId: string | null, agent: AgentKind, prompt: string) => {
  const session = useWorkspace.getState().createSession(projectId, agent)
  void sendPrompt(session.id, prompt)
  return session
}

export const stopRun = (sessionId: string) => {
  const runId = useWorkspace.getState().runningRuns[sessionId]
  if (!runId) return
  stoppedRuns.add(runId)
  void ipc.agentCancel(runId)
}
