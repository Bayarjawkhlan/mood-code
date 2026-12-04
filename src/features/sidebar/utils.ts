import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect } from 'react'

import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectChoice } from '@/features/workspace/types'

export const useStartDraft = () => {
  const navigate = useNavigate()
  return useCallback(
    (choice: ProjectChoice) => {
      const workspace = useWorkspace.getState()
      workspace.setDraftProject(choice)
      workspace.setPaletteOpen(false)
      void navigate({ to: '/' })
    },
    [navigate]
  )
}

// event.code, not event.key: with ⌥ held, macOS turns the N key into "˜".
const isNewSessionKey = (event: KeyboardEvent) =>
  event.metaKey && !event.ctrlKey && !event.shiftKey && event.code === 'KeyN'

export const useNewSessionShortcuts = () => {
  const startDraft = useStartDraft()

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isNewSessionKey(event)) return
      event.preventDefault()
      if (event.altKey) startDraft(NO_PROJECT)
      else useWorkspace.getState().setPaletteOpen(true)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [startDraft])
}
