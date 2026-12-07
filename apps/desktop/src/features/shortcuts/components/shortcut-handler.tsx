import { t } from '@lingui/core/macro'
import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { toast } from 'sonner'

import { watchMenuBar } from '@/features/menu-bar/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { isInTerminal } from '@/features/terminal/utils'

// Registers the app-wide commands; without this import they never reach the registry.
import '../commands'
import { useShortcuts } from '../store'
import { comboFromEvent, commandForKeys, focusChain, keysOf, thenStep } from '../utils'
import { PendingKeysHint } from './pending-keys-hint'

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn'])

const swallow = (event: KeyboardEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

export const ShortcutHandler = () => {
  const navigate = useNavigate()

  const hasUpgradeConflicts = useShortcuts((state) => state.hasUpgradeConflicts)
  const clearUpgradeConflicts = useShortcuts((state) => state.clearUpgradeConflicts)
  const pendingKeys = useShortcuts((state) => state.pendingKeys)

  // Deferred like the startup notice: a toast raised before the Toaster subscribes is dropped.
  useEffect(() => {
    if (!hasUpgradeConflicts) return
    const timer = setTimeout(() => {
      clearUpgradeConflicts()
      toast(t`New default shortcuts share keys with some of yours`, {
        description: t`Where both apply, yours runs. Review them in Settings → Keybindings.`,
        duration: 15_000,
        action: { label: t`Review`, onClick: () => useSettingsDialog.getState().open('keybindings') }
      })
    })
    return () => clearTimeout(timer)
  }, [hasUpgradeConflicts, clearUpgradeConflicts])

  useEffect(() => watchMenuBar(navigate), [navigate])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const { recorder, commands, overrides, pendingKeys, setPendingKeys } = useShortcuts.getState()
      if (recorder.kind === 'recording' || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (pendingKeys) {
        if (MODIFIER_KEYS.has(event.key)) return
        swallow(event)
        if (event.repeat) return
        setPendingKeys(null)
        const second = comboFromEvent(event)
        if (!second || second === 'Escape') return
        const typed = thenStep(pendingKeys, second)
        const command = commandForKeys(Object.values(commands), overrides, typed, focusChain(event.target))
        if (command && keysOf(command, overrides) === typed) command.run({ target, navigate })
        return
      }
      const combo = comboFromEvent(event)
      if (!combo) return
      const command = commandForKeys(Object.values(commands), overrides, combo, focusChain(event.target))
      if (!command) return
      // In a shell only ⌘ chords belong to the app; ⌃ and ⌥ chords are the shell's own keys.
      if (!event.metaKey && !command.inShell && isInTerminal(event.target)) return
      swallow(event)
      if (event.repeat) return
      if (keysOf(command, overrides) === combo) command.run({ target, navigate })
      else setPendingKeys(combo)
    }
    const cancelPending = () => {
      if (useShortcuts.getState().pendingKeys) useShortcuts.getState().setPendingKeys(null)
    }
    // Capture phase: CodeMirror, xterm and bubble-phase listeners never see keys that are commands.
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('blur', cancelPending)
    window.addEventListener('pointerdown', cancelPending, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('blur', cancelPending)
      window.removeEventListener('pointerdown', cancelPending, true)
    }
  }, [navigate])

  return pendingKeys ? <PendingKeysHint combo={pendingKeys} /> : null
}
