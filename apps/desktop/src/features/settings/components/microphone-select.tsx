import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { chosenMicrophone, isWebDeviceId, showDictationError, showRefusal } from '@/features/voice/microphone'
import { ipc } from '@/lib/ipc'
import { useSettings } from '../store'

const SYSTEM_DEFAULT = 'system'
const TEST_MS = 15_000

type Test = { id: number | null; timer: number | null }

type MicrophoneSelectProps = { id: string; describedBy: string }

export const MicrophoneSelect = ({ id, describedBy }: MicrophoneSelectProps) => {
  const { t } = useLingui()
  const value = useSettings((state) => state.voiceMicrophone)
  const update = useSettings((state) => state.update)

  const test = useRef<Test | null>(null)
  const [names, setNames] = useState<Array<string> | null>(null)
  const [level, setLevel] = useState<number | null>(null)

  const refresh = () => {
    ipc.voiceMicrophones().then(setNames, (error: unknown) => console.error('Could not list microphones', error))
  }

  const stopTest = () => {
    const running = test.current
    if (!running) return
    test.current = null
    if (running.timer !== null) window.clearTimeout(running.timer)
    if (running.id !== null) ipc.voiceDictationCancel(running.id).catch(showDictationError)
    setLevel(null)
  }

  useEffect(() => {
    void chosenMicrophone()
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      stopTest()
    }
  }, [])

  const handleTest = async () => {
    if (test.current) {
      stopTest()
      return
    }
    const running: Test = { id: null, timer: null }
    test.current = running
    setLevel(0)
    try {
      const started = await ipc.voiceMicrophoneTest(await chosenMicrophone(), (next) => {
        if (test.current === running) setLevel(next)
      })
      if (started.type === 'refused') {
        if (test.current === running) stopTest()
        showRefusal(started.reason)
        return
      }
      if (started.type === 'ended') {
        if (test.current === running) stopTest()
        return
      }
      if (test.current !== running) {
        await ipc.voiceDictationCancel(started.id)
        return
      }
      running.id = started.id
      running.timer = window.setTimeout(stopTest, TEST_MS)
      if (started.fellBack) toast(t`Your chosen microphone is not connected. Testing the system default.`)
      refresh()
    } catch (error) {
      if (test.current === running) stopTest()
      showDictationError(error)
    }
  }

  const isMissing = value !== '' && names !== null && !names.includes(value)
  return (
    <span className='flex items-center gap-2'>
      {level === null ? (
        isMissing ? (
          <span className='text-xs text-muted-foreground'>
            <Trans>Not connected · using System default</Trans>
          </span>
        ) : null
      ) : (
        <span
          role='meter'
          aria-label={t`Input level`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)}
          className='h-1.5 w-20 overflow-hidden bg-muted'
        >
          <span
            className='block h-full bg-git-added transition-[width] duration-100'
            style={{ width: `${Math.round(level * 100)}%` }}
          />
        </span>
      )}
      <Select
        value={value === '' ? SYSTEM_DEFAULT : value}
        onOpenChange={(isOpen) => (isOpen ? refresh() : undefined)}
        onValueChange={(next) => update({ voiceMicrophone: next === SYSTEM_DEFAULT ? '' : next })}
      >
        <SelectTrigger id={id} aria-describedby={describedBy} className='w-44 text-[13px]'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position='popper' align='end'>
          <SelectGroup>
            <SelectItem value={SYSTEM_DEFAULT} className='text-[13px]'>
              <Trans>System default</Trans>
            </SelectItem>
            {isMissing ? (
              <SelectItem value={value} className='text-[13px]'>
                {isWebDeviceId(value) ? <Trans>Disconnected microphone</Trans> : value}
              </SelectItem>
            ) : null}
            {(names ?? []).map((name) => (
              <SelectItem key={name} value={name} className='text-[13px]'>
                {name}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Button variant='outline' onClick={() => void handleTest()}>
        {level === null ? <Trans>Test</Trans> : <Trans>Stop</Trans>}
      </Button>
    </span>
  )
}
