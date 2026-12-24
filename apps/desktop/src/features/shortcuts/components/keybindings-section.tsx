import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import { RotateCcwIcon, SearchIcon } from 'lucide-react'
import { CATEGORY_LABELS, COMMAND_CATEGORIES, SECOND_STEP_MS } from '../constants'
import { useShortcuts } from '../store'
import type { CommandCategory, KeyBinding } from '../types'
import {
  SUGGEST_PROMPTS_COMMAND,
  comboFromEvent,
  heldModifiers,
  hintText,
  isOverridden,
  keysButtonFor,
  matchesQuery,
  paletteGroups,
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
  const hasSuggestions = useSettings((state) => state.suggestPrompts)

  const { t } = useLingui()
  const translate = useTranslate()

  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CommandCategory | 'all'>('all')
  const [isChangedOnly, setChangedOnly] = useState(false)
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
      action: { label: t`Undo`, onClick: () => useShortcuts.setState({ overrides: previous }) }
    })
  }

  const listed = [
    ...Object.values(commands).filter((command) => command.rebindable !== false),
    ...(hasSuggestions ? [SUGGEST_PROMPTS_COMMAND] : [])
  ]
  const visible = listed.filter(
    (command) =>
      matchesQuery(command, overrides, query) &&
      (category === 'all' || command.category === category) &&
      (!isChangedOnly || isOverridden(command, overrides))
  )
  const rows = paletteGroups(visible).flatMap((group) => group.commands)
  const filters = [
    { id: 'all' as const, label: t`All` },
    ...COMMAND_CATEGORIES.map((item) => ({ id: item, label: translate(CATEGORY_LABELS[item]) }))
  ]
  const trimmed = query.trim()
  return (
    <div className='flex flex-col gap-5'>
      <div className='flex flex-wrap items-center gap-2'>
        <label className='flex h-7 w-64 items-center gap-2 input-field px-2 text-muted-foreground'>
          <SearchIcon aria-hidden className='size-3.5 shrink-0' />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t`Search commands or press keys`}
            aria-label={t`Search keyboard shortcuts`}
            spellCheck={false}
            autoComplete='off'
            className='min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground'
          />
        </label>
        <Segmented value={category} options={filters} onChange={setCategory} label={t`Category`} />
        <div className='ml-auto flex items-center gap-3'>
          <label className='flex items-center gap-2 text-[13px] text-fg2'>
            <Switch size='sm' checked={isChangedOnly} onCheckedChange={setChangedOnly} />
            <Trans>Show changed only</Trans>
          </label>
          <Button
            variant='outline'
            size='sm'
            disabled={Object.keys(overrides).length === 0}
            onClick={handleResetAll}
            className='text-[13px]'
          >
            <RotateCcwIcon data-icon='inline-start' />
            <Trans>Reset all</Trans>
          </Button>
        </div>
      </div>

      <p className='text-[12.5px] text-muted-foreground'>
        <Trans>
          Click Change, then press the new keys. For a two-step shortcut, press the second key within a second. Escape
          cancels, Backspace removes the shortcut.
        </Trans>
      </p>

      <KeyConflicts onAnnounce={setAnnouncement} />

      {rows.length > 0 ? (
        <div role='table' aria-label={t`Keyboard shortcuts`} className='flex flex-col'>
          <div role='row' className='grid grid-cols-[96px_minmax(0,1fr)_200px_128px_112px] border-b border-line pb-2'>
            <span role='columnheader' className='label'>
              <Trans>Category</Trans>
            </span>
            <span role='columnheader' className='label'>
              <Trans>Command</Trans>
            </span>
            <span role='columnheader' className='label'>
              <Trans>Shortcut</Trans>
            </span>
            <span role='columnheader' className='label'>
              <Trans>When</Trans>
            </span>
            <span role='columnheader' className='sr-only'>
              <Trans>Change</Trans>
            </span>
          </div>
          {rows.map((command) => (
            <KeybindingRow key={command.id} command={command} held={held} onAnnounce={setAnnouncement} />
          ))}
        </div>
      ) : (
        <Empty className='py-16'>
          <EmptyHeader>
            <EmptyTitle className='text-[13px]'>
              {trimmed ? <Trans>No command matches “{trimmed}”</Trans> : <Trans>No command matches</Trans>}
            </EmptyTitle>
            <EmptyDescription className='text-xs'>
              <Trans>Search by name, or by keys like ⌘J.</Trans>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      <div role='status' aria-live='polite' className='sr-only'>
        {announcement}
      </div>
    </div>
  )
}
