import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useShortcuts } from '@/features/shortcuts/store'
import type { KeyCombo } from '@/features/shortcuts/types'
import { comboFromEvent, heldModifiers, speakCombo } from '@/features/shortcuts/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, TriangleAlertIcon } from 'lucide-react'
import { SCRIPT_ICONS, SCRIPT_RECORDER_ID } from '../constants'
import type { ProjectScript, ScriptIconId } from '../types'
import { saveScript, shortcutProblem } from '../utils'
import { ScriptIcon } from './script-icon'

type ScriptDialogProps = { projectId: string; script: ProjectScript | null; onClose: () => void }

const isPlain = (event: KeyboardEvent) => !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey

export const ScriptDialog = ({ projectId, script, onClose }: ScriptDialogProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const [name, setName] = useState(script?.name ?? '')
  const [icon, setIcon] = useState<ScriptIconId>(script?.icon ?? 'play')
  const [command, setCommand] = useState(script?.command ?? '')
  const [shortcut, setShortcut] = useState<KeyCombo | null>(script?.shortcut ?? null)
  const [isRecording, setIsRecording] = useState(false)
  const [held, setHeld] = useState('')

  // Window capture runs before Radix's Escape handler, and the borrowed recorder makes app shortcuts stand down.
  useEffect(() => {
    if (!isRecording) return
    useShortcuts.getState().startRecording(SCRIPT_RECORDER_ID)
    const stop = () => {
      setIsRecording(false)
      setHeld('')
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isPlain(event) && event.key === 'Tab') return stop()
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (isPlain(event) && event.key === 'Escape') return stop()
      if (isPlain(event) && (event.key === 'Backspace' || event.key === 'Delete')) {
        setShortcut(null)
        return stop()
      }
      const combo = comboFromEvent(event)
      if (!combo) return setHeld(heldModifiers(event))
      setShortcut(combo)
      stop()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      const { recorder, cancelRecording } = useShortcuts.getState()
      if (recorder.kind === 'recording' && recorder.commandId === SCRIPT_RECORDER_ID) cancelRecording()
    }
  }, [isRecording])

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!canSave) return
    saveScript(projectId, script?.id ?? null, { name: name.trim(), icon, command: command.trim(), shortcut })
    onClose()
  }

  const handleCommandKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && event.metaKey) {
      event.preventDefault()
      handleSubmit()
    }
  }

  const problem = shortcut ? shortcutProblem(shortcut, projectId, script?.id ?? null) : null
  const canSave = name.trim() !== '' && command.trim() !== '' && problem === null
  const spoken = shortcut ? speakCombo(shortcut) : ''
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='sm:max-w-md'>
        <form onSubmit={handleSubmit} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>{script ? <Trans>Edit project script</Trans> : <Trans>Add project script</Trans>}</DialogTitle>
            <DialogDescription>
              <Trans>
                Runs in a terminal tab of its own, in the project folder. Saved in Mood Code, not in the repository.
              </Trans>
            </DialogDescription>
          </DialogHeader>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='script-name'>
              <Trans>Name</Trans>
            </Label>
            <div className='flex gap-1.5'>
              <DropdownMenu>
                <IconTooltip label={t`Choose icon`}>
                  <DropdownMenuTrigger asChild>
                    <Button type='button' variant='outline' className='h-8 gap-1 px-2' aria-label={t`Icon`}>
                      <ScriptIcon id={icon} />
                      <ChevronDownIcon className='size-3 text-muted-foreground' />
                    </Button>
                  </DropdownMenuTrigger>
                </IconTooltip>
                <DropdownMenuContent align='start'>
                  <DropdownMenuRadioGroup value={icon} onValueChange={(value) => setIcon(value as ScriptIconId)}>
                    {SCRIPT_ICONS.map((item) => (
                      <DropdownMenuRadioItem key={item.id} value={item.id}>
                        <item.icon />
                        {translate(item.label)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <Input
                id='script-name'
                autoFocus
                value={name}
                placeholder='dev'
                autoComplete='off'
                spellCheck={false}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='script-shortcut'>
              <Trans>Shortcut</Trans>
            </Label>
            <button
              id='script-shortcut'
              type='button'
              aria-label={
                isRecording
                  ? t`Recording a shortcut. Press the keys, Escape cancels, Backspace removes it.`
                  : shortcut
                    ? t`Shortcut, now ${spoken}. Press to record.`
                    : t`Shortcut, now none. Press to record.`
              }
              onClick={() => setIsRecording((recording) => !recording)}
              onBlur={() => setIsRecording(false)}
              className={cn(
                'flex h-8 cursor-default items-center input-field px-2 text-left text-[13px] text-muted-foreground focus-ring',
                isRecording && 'border-ring bg-accent text-foreground',
                problem && 'border-destructive'
              )}
            >
              {isRecording ? (
                <span>{held ? `${held}…` : t`Press keys… (Backspace clears)`}</span>
              ) : shortcut ? (
                <ComboKeys combo={shortcut} className='bg-transparent text-foreground' />
              ) : (
                <span>
                  <Trans>None. Click to record</Trans>
                </span>
              )}
            </button>
            {problem ? (
              <p role='alert' className='flex items-center gap-1.5 text-xs text-foreground'>
                <TriangleAlertIcon className='size-3.5 shrink-0 text-destructive' />
                {problem}
              </p>
            ) : null}
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='script-command'>
              <Trans>Command</Trans>
            </Label>
            <Textarea
              id='script-command'
              value={command}
              placeholder='pnpm dev'
              spellCheck={false}
              onChange={(event) => setCommand(event.target.value)}
              onKeyDown={handleCommandKeyDown}
              className='min-h-20 font-mono text-xs'
            />
          </div>

          <DialogFooter>
            <Button type='button' variant='outline' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' disabled={!canSave}>
              <Trans>Save</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
