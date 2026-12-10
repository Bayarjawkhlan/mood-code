import { t } from '@lingui/core/macro'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTerminals } from '@/features/terminal/store'
import { paneProcesses, revealTerminalTab, terminalTitles } from '@/features/terminal/utils'
import { stopTurn } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { REFRESH_MS } from './constants'
import { portUrl } from './rows'
import { useActivityPanel } from './store'
import type { ActivityContext, StopTarget, Subject, Where } from './types'

// Reads again REFRESH_MS after each answer, never on a fixed beat, so a slow read never piles up behind itself.
export const usePolled = <T>(read: () => Promise<T>) => {
  const refreshKey = useActivityPanel((state) => state.refreshKey)

  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let isActive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      try {
        const value = await read()
        if (!isActive) return
        setData(value)
        setError(null)
      } catch (caught) {
        if (isActive) setError(String(caught))
      }
      if (isActive) timer = setTimeout(() => void tick(), REFRESH_MS)
    }
    void tick()
    return () => {
      isActive = false
      clearTimeout(timer)
    }
  }, [read, refreshKey])

  return { data, error }
}

// Built on every render: the panes live outside React, so a tab's shell id is read again with each refresh.
export const useActivityContext = (): ActivityContext => {
  const projects = useWorkspace((state) => state.projects)
  const threads = useWorkspace((state) => state.threads)
  const tabs = useTerminals((state) => state.tabs)

  return { projects, threads, tabs, panes: paneProcesses(), tabTitles: terminalTitles(tabs) }
}

export const closeActivityPanel = () => {
  useActivityPanel.getState().close()
  ipc.activityClose().catch((error: unknown) => console.error('Could not release the activity monitor', error))
}

export const openTerminalTab = (tabId: string, cwdKey: string | null) => {
  const workspace = useWorkspace.getState()
  if (workspace.activeProjectKey !== cwdKey) workspace.setActiveProjectKey(cwdKey)
  revealTerminalTab(tabId)
}

export const stopProcess = async (target: StopTarget) => {
  if (target.threadId !== null) stopTurn(target.threadId)
  try {
    await ipc.activityStop(target.pid)
    useActivityPanel.getState().refresh()
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not stop it: ${reason}`)
  }
}

export const openPortInBrowser = (port: number) => {
  openUrl(portUrl(port)).catch((error: unknown) => {
    const reason = String(error)
    toast.error(t`Could not open the browser: ${reason}`)
  })
}

export const copyPortUrl = async (port: number) => {
  try {
    const url = portUrl(port)
    await writeText(url)
    toast.success(t`Copied ${url}`)
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not copy: ${reason}`)
  }
}

export const subjectTitle = (subject: Subject) => {
  switch (subject.kind) {
    case 'app':
      return 'Mood Code'
    case 'thread':
      return subject.title ?? t`Thread`
    case 'server':
      return subject.label
    case 'terminal':
      return subject.title ?? t`Terminal`
  }
}

export const whereName = (where: Where) => {
  switch (where.kind) {
    case 'project':
      return where.name
    case 'none':
      return t`No project`
    case 'servers':
      return t`Agent servers`
    case 'otherWindows':
      return t`Other windows`
    case 'app':
      return 'Mood Code'
  }
}

export const formatCpu = (cpu: number) => {
  const value = new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: cpu < 10 ? 1 : 0 }).format(cpu)
  return `${value}%`
}
