import { RotateCcwIcon, TriangleAlertIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { useShortcuts } from '../store'
import type { Command } from '../types'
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

  const isMine = recorder.kind !== 'idle' && recorder.commandId === command.id
  const isRecording = isMine && recorder.kind === 'recording'

  const handleKeysClick = () => {
    if (isRecording) {
      cancelRecording()
      onAnnounce(`Recording cancelled. ${command.title} keeps its shortcut`)
      return
    }
    startRecording(command.id)
    onAnnounce(`Recording a shortcut for ${command.title}. Press the new keys. Escape cancels, Backspace removes it.`)
  }

  const handleBlur = () => {
    if (useShortcuts.getState().recorder.kind === 'recording' && isRecording) cancelRecording()
  }

  const handleReset = () => {
    resetKeys(command.id)
    if (useShortcuts.getState().recorder.kind === 'conflict') return
    onAnnounce(`${command.title} is back to ${command.defaultKeys ? speakCombo(command.defaultKeys) : 'no shortcut'}`)
    keysButtonFor(command.id)?.focus()
  }

  const handleReplace = () => {
    if (recorder.kind !== 'conflict') return
    const other = commands[recorder.otherId]
    replaceConflict()
    onAnnounce(
      `${command.title} is now ${speakCombo(recorder.combo)}. ${other?.title ?? 'The other command'} has no shortcut.`
    )
    keysButtonFor(command.id)?.focus()
  }

  const handleCancelConflict = () => {
    cancelRecording()
    onAnnounce(`${command.title} keeps its shortcut`)
    keysButtonFor(command.id)?.focus()
  }

  const combo = keysOf(command, overrides)
  const context = contextLabel(command.when)
  const defaultLabel = command.defaultKeys ? formatCombo(command.defaultKeys) : 'no shortcut'
  const conflictWith = recorder.kind === 'conflict' && isMine ? commands[recorder.otherId] : undefined
  const hint = isRecording && recorder.kind === 'recording' ? recorder.hint : null
  const firstStep = isRecording && recorder.kind === 'recording' ? recorder.firstStep : null
  const otherKeys = conflictWith ? keysOf(conflictWith, overrides) : null
  const recordingLabel = firstStep ? `${formatStep(firstStep)} …` : held ? `${held}…` : 'Press keys…'
  return (
    <div className="flex flex-col">
      <div className="flex min-h-12 items-center gap-3 px-4 py-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[13px] leading-5 text-foreground">{command.title}</span>
          {context ? <span className="text-xs leading-4 text-muted-foreground">{context}</span> : null}
        </div>
        {isOverridden(command, overrides) ? (
          <IconTooltip label={`Reset to ${defaultLabel}`}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Reset ${command.title} to ${command.defaultKeys ? speakCombo(command.defaultKeys) : 'no shortcut'}`}
              onClick={handleReset}
              className="text-muted-foreground hover:text-foreground"
            >
              <RotateCcwIcon />
            </Button>
          </IconTooltip>
        ) : null}
        <button
          type="button"
          data-keys-for={command.id}
          aria-label={
            isRecording
              ? `Recording a shortcut for ${command.title}`
              : `Change the shortcut for ${command.title}, now ${combo ? speakCombo(combo) : 'none'}`
          }
          onClick={handleKeysClick}
          onBlur={handleBlur}
          className={cn(
            'input-field focus-ring flex h-7 min-w-32 shrink-0 cursor-default items-center justify-end gap-1 px-1.5 text-xs text-muted-foreground hover:border-input',
            isRecording && 'border-ring bg-accent text-foreground'
          )}
        >
          {isRecording ? (
            <span className="px-1">{recordingLabel}</span>
          ) : combo ? (
            <ComboKeys combo={combo} className="bg-transparent text-foreground" />
          ) : (
            <span className="px-1">None</span>
          )}
        </button>
      </div>

      {hint ? (
        <p className="flex items-center gap-2 px-4 pb-2.5 text-xs text-foreground">
          <TriangleAlertIcon className="size-3.5 shrink-0 text-muted-foreground" />
          {hintText(hint, formatCombo)}
        </p>
      ) : null}

      {recorder.kind === 'conflict' && isMine ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3 text-xs text-foreground">
          <TriangleAlertIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            {otherKeys && otherKeys !== recorder.combo
              ? `${formatCombo(recorder.combo)} overlaps ${formatCombo(otherKeys)}, the shortcut for `
              : `${formatCombo(recorder.combo)} is already the shortcut for `}
            <span className="font-medium">{conflictWith?.title ?? 'another command'}</span>. Replace it and that command
            will have none.
          </span>
          <span className="flex gap-1.5">
            <Button size="sm" variant="secondary" autoFocus onClick={handleReplace}>
              Replace
            </Button>
            <Button size="sm" variant="ghost" onClick={handleCancelConflict}>
              Cancel
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  )
}
