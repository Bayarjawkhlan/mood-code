import type { useNavigate } from '@tanstack/react-router'
import { botPath } from '@/features/bots/utils'
import { fullPageOfPath } from '@/features/shell/pages'
import { openPage, rememberWorkspaceHref } from '@/features/shell/utils'
import { useSplits } from '@/features/splits/store'
import { useTabs } from './store'
import type { PageTabId } from './types'

type Navigate = ReturnType<typeof useNavigate>

const isShowingSplits = () => window.location.pathname.startsWith('/threads/')

export const showThread = (threadId: string, navigate: Navigate) =>
  void navigate({ to: '/threads/$threadId', params: { threadId } })

// A thread shown in one of several splits closes its split; the only split shows the neighbouring tab instead,
// quietly when a page or the new thread page covers the splits.
export const closeThreadTab = (threadId: string, navigate: Navigate) => {
  const at = useTabs.getState().threadIds.indexOf(threadId)
  useTabs.getState().closeThread(threadId)
  const { splits, close } = useSplits.getState()
  const shownAt = splits.findIndex((split) => split.threadId === threadId)
  if (shownAt === -1) return
  if (splits.length > 1) {
    close(shownAt)
    return
  }
  const rest = useTabs.getState().threadIds
  const next = rest[Math.min(Math.max(at, 0), rest.length - 1)] ?? null
  if (isShowingSplits()) {
    if (next === null) close(shownAt)
    else showThread(next, navigate)
    return
  }
  const [split] = splits
  useSplits.setState({ splits: next !== null && split ? [{ ...split, threadId: next, subId: null }] : [], focused: 0 })
  rememberWorkspaceHref(next === null ? '/' : `/threads/${next}`)
}

export const closePageTab = (page: PageTabId, navigate: Navigate) => {
  useTabs.getState().closePage(page)
  if (fullPageOfPath(window.location.pathname) === page) openPage('workspace', navigate)
}

export const closeBotTab = (botId: string, navigate: Navigate) => {
  useTabs.getState().closeBot(botId)
  if (botPath(window.location.pathname) === botId) openPage('workspace', navigate)
}

export const showThreadTab = (position: number, navigate: Navigate) => {
  const threadId = useTabs.getState().threadIds[position - 1]
  if (threadId !== undefined) showThread(threadId, navigate)
}
