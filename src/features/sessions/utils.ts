import { toast } from 'sonner'

import { useSettings } from '@/features/settings/store'
import { newId, useWorkspace } from '@/features/workspace/store'
import { titleFromPrompt } from '@/features/workspace/utils'
import { type AgentEvent, ipc } from '@/lib/ipc'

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

export const sendPrompt = async (sessionId: string, prompt: string) => {
  const workspace = useWorkspace.getState()
  const settings = useSettings.getState()
  const session = workspace.sessions.find((candidate) => candidate.id === sessionId)
  const project = workspace.projects.find((candidate) => candidate.id === session?.projectId)
  if (!session || !project || workspace.runningRuns[sessionId]) return

  if (session.items.length === 0) workspace.updateSession(sessionId, { title: titleFromPrompt(prompt) })
  workspace.appendItem(sessionId, { id: newId(), kind: 'user', text: prompt })

  const runId = newId()
  const model = session.agent === 'claude' ? settings.claudeModel : settings.codexModel
  workspace.setRunning(sessionId, runId)
  try {
    await ipc.agentRun(
      {
        runId,
        agent: session.agent,
        cwd: project.path,
        prompt,
        resumeId: session.externalId,
        model: model.trim() || null,
        access: settings.access
      },
      (event) => applyEvent(sessionId, event)
    )
  } catch (error) {
    const message = String(error)
    workspace.appendItem(sessionId, { id: newId(), kind: 'notice', text: message, tone: 'error' })
    toast.error(message)
  } finally {
    useWorkspace.getState().setRunning(sessionId, null)
  }
}

export const stopRun = (sessionId: string) => {
  const runId = useWorkspace.getState().runningRuns[sessionId]
  if (runId) void ipc.agentCancel(runId)
}
