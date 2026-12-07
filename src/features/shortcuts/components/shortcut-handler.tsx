import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { toast } from 'sonner'

import { watchMenuBar } from '@/features/menu-bar/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { isInTerminal } from '@/features/terminal/utils'

// Registers the app-wide commands; without this import they never reach the registry.
import '../commands'
import { useShortcuts } from '../store'
import { comboFromEvent, commandForKeys, focusChain } from '../utils'

export const ShortcutHandler = () => {
  const navigate = useNavigate()

  const hasUpgradeConflicts = useShortcuts((state) => state.hasUpgradeConflicts)
  const clearUpgradeConflicts = useShortcuts((state) => state.clearUpgradeConflicts)

  // Deferred like the startup notice: a toast raised before the Toaster subscribes is dropped.
  useEffect(() => {
    if (!hasUpgradeConflicts) return
    const timer = setTimeout(() => {
      clearUpgradeConflicts()
      toast('New default shortcuts share keys with some of yours', {
        description: 'Where both apply, yours runs. Review them in Settings → Keybindings.',
        duration: 15_000,
        action: { label: 'Review', onClick: () => useSettingsDialog.getState().open('keybindings') }
      })
    })
    return () => clearTimeout(timer)
  }, [hasUpgradeConflicts, clearUpgradeConflicts])

  useEffect(() => watchMenuBar(navigate), [navigate])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const { recorder, commands, overrides } = useShortcuts.getState()
      if (recorder.kind === 'recording' || event.isComposing) return
      const combo = comboFromEvent(event)
      if (!combo) return
      const command = commandForKeys(Object.values(commands), overrides, combo, focusChain(event.target))
      if (!command) return
      // In a shell only ⌘ chords belong to the app; ⌃ and ⌥ chords are the shell's own keys.
      if (!event.metaKey && !command.inShell && isInTerminal(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) command.run({ target: event.target instanceof Element ? event.target : null, navigate })
    }
    // Capture phase: CodeMirror, xterm and bubble-phase listeners never see keys that are commands.
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [navigate])

  return null
}
