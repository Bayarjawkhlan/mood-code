import { useRouter, useRouterState } from '@tanstack/react-router'

import type { EditorVisibility } from './types'

export const isEditorVisible = (editorOpen: EditorVisibility, tabCount: number) =>
  editorOpen === 'shown' || (editorOpen === 'auto' && tabCount > 0)

export const useHistoryNav = () => {
  const router = useRouter()
  const index = useRouterState({ select: (state) => state.location.state.__TSR_index })

  // The web view starts with a fresh history, so entries past the current index are exactly the forward stack.
  const canGoForward = index < window.history.length - 1

  return {
    canGoBack: index > 0,
    canGoForward,
    back: () => router.history.back(),
    forward: () => router.history.forward()
  }
}

export const isMacOS = () => navigator.userAgent.includes('Mac')
