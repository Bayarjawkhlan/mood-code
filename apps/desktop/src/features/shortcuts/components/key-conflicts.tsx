import { Trans, useLingui } from '@lingui/react/macro'
import { TriangleAlertIcon } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useTranslate } from '@/lib/i18n'

import { useShortcuts } from '../store'
import { keysButtonFor, listConflicts } from '../utils'
import { ComboKeys } from './combo-keys'

type KeyConflictsProps = { onAnnounce: (message: string) => void }

export const KeyConflicts = ({ onAnnounce }: KeyConflictsProps) => {
  const commands = useShortcuts((state) => state.commands)
  const overrides = useShortcuts((state) => state.overrides)
  const startRecording = useShortcuts((state) => state.startRecording)

  const { t } = useLingui()
  const translate = useTranslate()

  const handleChange = (commandId: string, title: string) => {
    startRecording(commandId)
    keysButtonFor(commandId)?.focus()
    onAnnounce(t`Recording a shortcut for ${title}. Press the new keys. Escape cancels, Backspace removes it.`)
  }

  const conflicts = listConflicts(Object.values(commands), overrides)
  if (conflicts.length === 0) return null
  return (
    <Alert>
      <TriangleAlertIcon />
      <AlertTitle className="text-[13px]">
        <Trans>Some keys run more than one command</Trans>
      </AlertTitle>
      <AlertDescription className="text-xs">
        <p>
          <Trans>Where your own shortcut and a default apply in the same place, yours runs.</Trans>
        </p>
        <ul className="flex flex-col gap-1.5">
          {conflicts.map((conflict) => (
            <li key={conflict.combo} className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <ComboKeys combo={conflict.combo} />
              {conflict.commands.map((command, index) => (
                <span key={command.id} className="inline-flex items-center gap-1.5">
                  {index > 0 ? (
                    <span>
                      <Trans>and</Trans>
                    </span>
                  ) : null}
                  {command.rebindable === false ? (
                    <span className="text-foreground">{translate(command.title)}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleChange(command.id, translate(command.title))}
                      className="focus-ring rounded text-foreground underline underline-offset-2"
                    >
                      {translate(command.title)}
                    </button>
                  )}
                </span>
              ))}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
