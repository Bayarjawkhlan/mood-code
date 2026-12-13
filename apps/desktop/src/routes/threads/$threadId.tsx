import { createFileRoute, redirect } from '@tanstack/react-router'
import { showChatOfThread } from '@/features/bots/utils'
import { showRunOfThread } from '@/features/schedules/utils'

export const Route = createFileRoute('/threads/$threadId')({
  beforeLoad: ({ params, preload }) => {
    if (preload) return
    if (showRunOfThread(params.threadId)) throw redirect({ to: '/schedules' })
    const botId = showChatOfThread(params.threadId)
    if (botId !== null) throw redirect({ to: '/bots/$botId', params: { botId } })
  }
})
