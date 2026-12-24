import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { RotateCcwIcon, TriangleAlertIcon } from 'lucide-react'
import { CATEGORY_LABELS } from '../constants'
import { useShortcuts } from '../store'
import type { Command, KeyBinding } from '../types'
import {
  contextLabel,
  formatCombo,
  formatStep,
  hintText,
  isOverridden,
  keysButtonFor,
  keysOf,
  speakCombo
} from '../utils'
import { ComboKeys } from './combo-keys'
import { IconTooltip } from './icon-button'

type ConflictTextProps = { combo: KeyBinding; otherKeys: KeyBinding | null; other: Command | undefined }

const ConflictText = ({ combo, otherKeys, other }: ConflictTextProps) => {
  const translate = useTranslate()
  const keys = formatCombo(combo)
  const overlapped = otherKeys && otherKeys !== combo ? formatCombo(otherKeys) : null
  const name = <span className='font-medium'>{other ? translate(other.title) : <Trans>another command</Trans>}</span>
  return overlapped ? (
    <Trans>
      {keys} overlaps {overlapped}, the shortcut for {name}. Replace it and that command will have none.
    </Trans>
  ) : (
    <Trans>
      {keys} is already the shortcut for {name}. Replace it and that command will have none.
    </Trans>
  )
}

type KeybindingRowProps = {
  command: Command
  // Modifiers held while recording, shown as the combination forms.
  held: string
  onAnnounce: (message: string) => void
}

export const KeybindingRow = ({ command, held, onAnnounce }: KeybindingRowProps) => {
  const overrides = useShortcuts((state) => state.overrides)
  const recorder = useShortcuts((state) => state.recorder)
  const commands = useShortcuts((state) => state.commands)
  const startRecording = useShortcuts((state) => state.startRecording)
  const cancelRecording = useShortcuts((state) => state.cancelRecording)
  const resetKeys = useShortcuts((state) => state.resetKeys)
  const replaceConflict = useShortcuts((state) => state.replaceConflict)

  const { t } = useLingui()
  const translate = useTranslate()

  const isMine = recorder.kind !== 'idle' && recorder.commandId === command.id
  const isRecording = isMine && recorder.kind === 'recording'
  const title = translate(command.title)
  const spokenDefault = command.defaultKeys ? speakCombo(command.defaultKeys) : null

  const handleKeysClick = () => {
    if (isRecording) {
      cancelRecording()
      onAnnounce(t`Recording cancelled. ${title} keeps its shortcut`)
      return
    }
    startRecording(command.id)
    onAnnounce(t`Recording a shortcut for ${title}. Press the new keys. Escape cancels, Backspace removes it.`)
  }

  const handleBlur = () => {
    if (useShortcuts.getState().recorder.kind === 'recording' && isRecording) cancelRecording()
  }

  const handleReset = () => {
    resetKeys(command.id)
    if (useShortcuts.getState().recorder.kind === 'conflict') return
    onAnnounce(spokenDefault ? t`${title} is back to ${spokenDefault}` : t`${title} is back to no shortcut`)
    keysButtonFor(command.id)?.focus()
  }

  const handleReplace = () => {
    if (recorder.kind !== 'conflict') return
    const other = commands[recorder.otherId]
    replaceConflict()
    const spoken = speakCombo(recorder.combo)
    const otherTitle = other ? translate(other.title) : null
    onAnnounce(
      otherTitle
        ? t`${title} is now ${spoken}. ${otherTitle} has no shortcut.`
        : t`${title} is now ${spoken}. The other command has no shortcut.`
    )
    keysButtonFor(command.id)?.focus()
  }

  const handleCancelConflict = () => {
    cancelRecording()
    onAnnounce(t`${title} keeps its shortcut`)
    keysButtonFor(command.id)?.focus()
  }

  const combo = keysOf(command, overrides)
  const context = contextLabel(command.when)
  const defaultLabel = command.defaultKeys ? formatCombo(command.defaultKeys) : null
  const conflictWith = recorder.kind === 'conflict' && isMine ? commands[recorder.otherId] : undefined
  const hint = isRecording && recorder.kind === 'recording' ? recorder.hint : null
  const firstStep = isRecording && recorder.kind === 'recording' ? recorder.firstStep : null
  const otherKeys = conflictWith ? keysOf(conflictWith, overrides) : null
  const recordingLabel = firstStep ? `${formatStep(firstStep)} …` : held ? `${held}…` : t`Press keys…`
  const spokenKeys = combo ? speakCombo(combo) : null
  return (
    <div role='row' className='flex flex-col border-b border-line'>
      <div className='grid min-h-10 grid-cols-[96px_minmax(0,1fr)_200px_128px_112px] items-center py-1.5'>
        <span
          role='cell'
          title={command.source}
          className='truncate pr-2 font-mono text-[11.5px] text-muted-foreground'
        >
          {command.source ?? translate(CATEGORY_LABELS[command.category])}
        </span>
        <span role='cell' className='truncate pr-4 text-[13px] text-foreground'>
          {title}
        </span>
        <span role='cell' className='flex min-w-0 items-center text-xs'>
          {isRecording ? (
            <span className='rounded-sm border border-ring px-1.5 py-0.5 text-foreground'>{recordingLabel}</span>
          ) : combo ? (
            <ComboKeys combo={combo} className='border border-line bg-transparent font-mono text-foreground' />
          ) : (
            <span className='font-mono text-muted-foreground'>
              <Trans>Not set</Trans>
            </span>
          )}
        </span>
        <span role='cell' className='truncate text-[12.5px] text-muted-foreground'>
          {context ?? <Trans>Always</Trans>}
        </span>
        <span role='cell' className='flex items-center justify-end gap-0.5'>
          {isOverridden(command, overrides) ? (
            <IconTooltip label={defaultLabel ? t`Reset to ${defaultLabel}` : t`Reset to no shortcut`}>
              <Button
                variant='ghost'
                size='icon-xs'
                aria-label={spokenDefault ? t`Reset ${title} to ${spokenDefault}` : t`Reset ${title} to no shortcut`}
                onClick={handleReset}
                className='text-muted-foreground hover:text-foreground'
              >
                <RotateCcwIcon />
              </Button>
            </IconTooltip>
          ) : null}
          {command.rebindable === false ? (
            <span className='px-2 text-[12.5px] text-muted-foreground'>
              <Trans context='key'>Fixed</Trans>
            </span>
          ) : (
            <Button
              variant='ghost'
              size='xs'
              data-keys-for={command.id}
              aria-label={
                isRecording
                  ? t`Recording a shortcut for ${title}`
                  : spokenKeys
                    ? t`Change the shortcut for ${title}, now ${spokenKeys}`
                    : t`Change the shortcut for ${title}, now none`
              }
              onClick={handleKeysClick}
              onBlur={handleBlur}
              className={cn('text-[12.5px] text-fg2 hover:text-foreground', isRecording && 'text-foreground')}
            >
              {isRecording ? <Trans>Cancel</Trans> : combo ? <Trans>Change</Trans> : <Trans>Record</Trans>}
            </Button>
          )}
        </span>
      </div>

      {hint ? (
        <p className='flex items-center gap-2 pb-2.5 text-xs text-foreground'>
          <TriangleAlertIcon className='size-3.5 shrink-0 text-muted-foreground' />
          {hintText(hint, formatCombo)}
        </p>
      ) : null}

      {recorder.kind === 'conflict' && isMine ? (
        <div role='alert' className='flex flex-wrap items-center gap-x-3 gap-y-2 pb-3 text-xs text-foreground'>
          <TriangleAlertIcon className='size-3.5 shrink-0 text-muted-foreground' />
          <span className='min-w-0 flex-1'>
            <ConflictText combo={recorder.combo} otherKeys={otherKeys} other={conflictWith} />
          </span>
          <span className='flex gap-1.5'>
            <Button size='sm' variant='secondary' autoFocus onClick={handleReplace}>
              <Trans>Replace</Trans>
            </Button>
            <Button size='sm' variant='ghost' onClick={handleCancelConflict}>
              <Trans>Cancel</Trans>
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  )
}
