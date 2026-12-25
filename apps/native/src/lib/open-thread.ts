import { router } from 'expo-router'

// A thread lives in the drawer, so a push from a screen above it would stack a second drawer; this returns to the first.
export function openThread(threadId: string) {
  router.dismissTo({ pathname: '/thread/[threadId]', params: { threadId } })
}
