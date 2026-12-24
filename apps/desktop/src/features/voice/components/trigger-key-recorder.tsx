import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useSettings } from '@/features/settings/store'
import { isMacOS } from '@/lib/utils'
import { useAnywhere } from '../anywhere'
import { NOTHING_RECORDED, recordKey, triggerKeyText } from '../trigger-key'

type TriggerKeyRecorderProps = { id: string; describedBy: string }

export const TriggerKeyRecorder = ({ id, describedBy }: TriggerKeyRecorderProps) => {
  const { t } = useLingui()
  const chosen = useSettings((state) => state.voiceAnywhereKey)
  const update = useSettings((state) => state.update)
  const defaultKey = useAnywhere((state) => state.info?.defaultKey ?? 'default')
  const isRecording = useAnywhere((state) => state.isRecordingKey)

  const recording = useRef(NOTHING_RECORDED)
  const [hasWrongKey, setHasWrongKey] = useState(false)

  useEffect(() => {
    if (!isRecording) return
    recording.current = NOTHING_RECORDED
    const handleKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const answer = recordKey(recording.current, event)
      if (answer.type === 'waiting') {
        ;({ recording: recording.current } = answer)
        setHasWrongKey(answer.hasWrongKey)
        return
      }
      if (answer.type === 'recorded') {
        update({ voiceAnywhereKey: answer.key === defaultKey ? 'default' : answer.key })
      }
      useAnywhere.setState({ isRecordingKey: false })
    }
    const stop = () => useAnywhere.setState({ isRecordingKey: false })
    window.addEventListener('keydown', handleKey, { capture: true })
    window.addEventListener('keyup', handleKey, { capture: true })
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('keydown', handleKey, { capture: true })
      window.removeEventListener('keyup', handleKey, { capture: true })
      window.removeEventListener('blur', stop)
      stop()
    }
  }, [isRecording, defaultKey, update])

  const handleClick = () => {
    setHasWrongKey(false)
    useAnywhere.setState({ isRecordingKey: !isRecording })
  }

  const name = triggerKeyText(chosen === 'default' ? defaultKey : chosen)
  return (
    <div className='flex flex-col items-end gap-1.5'>
      <div className='flex items-center gap-2'>
        <span className='rounded-sm border border-line px-1.5 py-0.5 text-xs text-foreground'>
          {isRecording ? t`Press one key…` : name}
        </span>
        <Button
          id={id}
          aria-describedby={describedBy}
          aria-label={isRecording ? t`Cancel recording the key` : t`Change the key, now ${name}`}
          variant='outline'
          size='sm'
          onClick={handleClick}
        >
          {isRecording ? <Trans>Cancel</Trans> : <Trans>Change</Trans>}
        </Button>
        {chosen === 'default' || isRecording ? null : (
          <Button variant='ghost' size='sm' onClick={() => update({ voiceAnywhereKey: 'default' })}>
            <Trans>Reset</Trans>
          </Button>
        )}
      </div>
      {isRecording && hasWrongKey ? (
        <p role='alert' className='max-w-72 text-right text-xs text-foreground'>
          <KeysThatWork />
        </p>
      ) : null}
    </div>
  )
}

const KeysThatWork = () =>
  isMacOS() ? (
    <Trans>Press only Control, Option or Command, on the left or on the right.</Trans>
  ) : (
    <Trans>Press only Ctrl, Alt or the Windows key, on the left or on the right.</Trans>
  )
