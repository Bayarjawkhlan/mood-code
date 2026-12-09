import { createFileRoute, redirect } from '@tanstack/react-router'
import { showRunOfThread } from '@/features/schedules/utils'

export const Route = createFileRoute('/threads/$threadId_/$subThreadId')({
  beforeLoad: ({ params, preload }) => {
    if (!preload && showRunOfThread(params.threadId)) throw redirect({ to: '/schedules' })
  }
})
