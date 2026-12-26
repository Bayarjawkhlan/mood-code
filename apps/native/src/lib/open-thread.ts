import { router } from 'expo-router'

// Threads and bots live in the drawer, so a push from a screen above it would stack a second drawer; this returns to the first.
export function openThread(threadId: string) {
  router.dismissTo({ pathname: '/thread/[threadId]', params: { threadId } })
}

export function openBot(botId: string) {
  router.dismissTo({ pathname: '/bot/[botId]', params: { botId } })
}

// A job opens over the drawer, from the board, a thread, the Inbox or an alert.
export function openJob(jobId: string) {
  router.push({ pathname: '/job/[jobId]', params: { jobId } })
}
