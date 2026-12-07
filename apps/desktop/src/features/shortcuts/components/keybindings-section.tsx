import { Trans, useLingui } from '@lingui/react/macro'
import { RotateCcwIcon, SearchIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useTranslate } from '@/lib/i18n'

import { CATEGORY_LABELS, SECOND_STEP_MS } from '../constants'
import { useShortcuts } from '../store'
import type { KeyBinding } from '../types'
import {
  comboFromEvent,
  groupByCategory,
  heldModifiers,
  hintText,
  keysButtonFor,
  matchesQuery,
  speakCombo,
  thenStep
} from '../utils'
import { KeyConflicts } from './key-conflicts'
import { KeybindingRow } from './keybinding-row'

const isPlain = (event: KeyboardEvent) => !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey

const swallow = (event: KeyboardEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

export const KeybindingsSection = () => {
  const commands = useShortcuts((state) => state.commands)
  const overrides = useShortcuts((state) => state.overrides)
  const recorderKind = useShortcuts((state) => state.recorder.kind)
  const resetAll = useShortcuts((state) => state.resetAll)

  const { t } = useLingui()
  const translate = useTranslate()

  const [query, setQuery] = useState('')
  const [held, setHeld] = useState('')
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => () => useShortcuts.getState().cancelRecording(), [])

  // Window capture runs before Radix's Escape handler; the shortcut handler stands down while recording.
  useEffect(() => {
    if (recorderKind === 'idle') return
    const titleOf = (commandId: string) => {
      const command = useShortcuts.getState().commands[commandId]
      return command ? translate(command.title) : t`This command`
    }
    let secondStepTimer: ReturnType<typeof setTimeout> | undefined

    const announceResult = (title: string, binding: KeyBinding) => {
      const { recorder } = useShortcuts.getState()
      const spoken = speakCombo(binding)
      if (recorder.kind === 'idle') setAnnouncement(t`${title} is now ${spoken}`)
      if (recorder.kind === 'recording' && recorder.hint) setAnnouncement(hintText(recorder.hint, speakCombo))
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const state = useShortcuts.getState()
      const { recorder } = state
      if (recorder.kind === 'conflict') {
        if (event.key !== 'Escape') return
        swallow(event)
        state.cancelRecording()
        keysButtonFor(recorder.commandId)?.focus()
        const title = titleOf(recorder.commandId)
        setAnnouncement(t`${title} keeps its shortcut`)
        return
      }
      if (recorder.kind !== 'recording') return
      const title = titleOf(recorder.commandId)
      if (isPlain(event) && event.key === 'Tab') {
        state.cancelRecording()
        return
      }
      swallow(event)
      if (event.repeat) return
      if (isPlain(event) && event.key === 'Escape') {
        state.cancelRecording()
        setAnnouncement(t`Recording cancelled. ${title} keeps its shortcut`)
        return
      }
      if (isPlain(event) && (event.key === 'Backspace' || event.key === 'Delete')) {
        state.setKeys(recorder.commandId, null)
        setAnnouncement(t`${title} has no shortcut now`)
        return
      }
      const combo = comboFromEvent(event)
      if (!combo) {
        setHeld(heldModifiers(event))
        return
      }
      clearTimeout(secondStepTimer)
      const firstStep = recorder.firstStep
      state.recordKeys(combo)
      if (firstStep) return announceResult(title, thenStep(firstStep, combo))
      const next = useShortcuts.getState().recorder
      if (next.kind !== 'recording' || !next.firstStep) return announceResult(title, combo)
      setAnnouncement(`${speakCombo(combo)}. Press a second key now for a two-step shortcut.`)
      secondStepTimer = setTimeout(() => {
        useShortcuts.getState().finishRecording()
        announceResult(title, combo)
      }, SECOND_STEP_MS)
    }
    const handleKeyUp = (event: KeyboardEvent) => setHeld(heldModifiers(event))

    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('keyup', handleKeyUp, true)
    return () => {
      clearTimeout(secondStepTimer)
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('keyup', handleKeyUp, true)
      setHeld('')
    }
  }, [recorderKind, t, translate])

  const handleResetAll = () => {
    const previous = overrides
    resetAll()
    setAnnouncement(t`Every shortcut is back to its default`)
    toast(t`Keyboard shortcuts reset to defaults`, {
      // The open dialog sets pointer-events: none on <body>, which the toaster inherits.
      className: 'pointer-events-auto',
      action: { label: t`Undo`, onClick: () => useShortcuts.setState({ overrides: previous }) }
    })
  }

  const visible = Object.values(commands).filter(
    (command) => command.rebindable !== false && matchesQuery(command, overrides, query)
  )
  const groups = groupByCategory(visible)
  const trimmed = query.trim()
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-2">
        <InputGroup className="h-8 flex-1">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t`Search commands or keys`}
            aria-label={t`Search keyboard shortcuts`}
            spellCheck={false}
            autoComplete="off"
            className="md:text-[13px]"
          />
        </InputGroup>
        <Button
          variant="ghost"
          size="sm"
          disabled={Object.keys(overrides).length === 0}
          onClick={handleResetAll}
          className="text-[13px] text-muted-foreground"
        >
          <RotateCcwIcon data-icon="inline-start" />
          <Trans>Reset all</Trans>
        </Button>
      </div>

      <p className="px-1 text-xs text-muted-foreground">
        <Trans>
          Click a shortcut, then press the new keys. For a two-step shortcut, press the second key within a second.
          Escape cancels, Backspace removes the shortcut.
        </Trans>
      </p>

      <KeyConflicts onAnnounce={setAnnouncement} />

      {groups.length > 0 ? (
        groups.map((group) => (
          <section
            key={group.category}
            aria-labelledby={`keys-group-${group.category}`}
            className="flex flex-col gap-2"
          >
            <h3 id={`keys-group-${group.category}`} className="px-1 text-xs font-medium text-muted-foreground">
              {translate(CATEGORY_LABELS[group.category])}
            </h3>
            <div className="divide-y rounded-lg border bg-card">
              {group.commands.map((command) => (
                <KeybindingRow key={command.id} command={command} held={held} onAnnounce={setAnnouncement} />
              ))}
            </div>
          </section>
        ))
      ) : (
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyTitle className="text-[13px]">
              <Trans>No command matches “{trimmed}”</Trans>
            </EmptyTitle>
            <EmptyDescription className="text-xs">
              <Trans>Search by name, or by keys like ⌘J.</Trans>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  )
}
