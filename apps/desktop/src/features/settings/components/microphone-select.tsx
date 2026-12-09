import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { openMicrophone, watchLevel } from '@/features/composer/utils'
import { useSettings } from '../store'

const SYSTEM_DEFAULT = 'system'
const TEST_MS = 15_000

type Device = { id: string; label: string }

const listInputs = async (): Promise<Array<Device>> => {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((device) => device.kind === 'audioinput' && device.deviceId !== '' && device.deviceId !== 'default')
    .map((device) => ({ id: device.deviceId, label: device.label }))
}

type MicrophoneSelectProps = { id: string; describedBy: string }

export const MicrophoneSelect = ({ id, describedBy }: MicrophoneSelectProps) => {
  const { t } = useLingui()
  const value = useSettings((state) => state.voiceMicrophone)
  const update = useSettings((state) => state.update)

  const stopTest = useRef<(() => void) | null>(null)
  const [devices, setDevices] = useState<Array<Device> | null>(null)
  const [level, setLevel] = useState<number | null>(null)

  useEffect(() => {
    const refresh = () => {
      listInputs().then(setDevices, (error: unknown) => console.error('Could not list microphones', error))
    }
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', refresh)
      stopTest.current?.()
    }
  }, [])

  const handleTest = async () => {
    if (stopTest.current) {
      stopTest.current()
      return
    }
    try {
      const { stream, fellBack } = await openMicrophone(value)
      if (fellBack) toast(t`Your chosen microphone is not connected. Testing the system default.`)
      const stopLevel = watchLevel(stream, setLevel)
      const timer = window.setTimeout(() => stopTest.current?.(), TEST_MS)
      stopTest.current = () => {
        window.clearTimeout(timer)
        stopLevel()
        for (const track of stream.getTracks()) track.stop()
        stopTest.current = null
        setLevel(null)
      }
      setLevel(0)
      // Names only show once the microphone has been allowed.
      setDevices(await listInputs())
    } catch (error) {
      toast.error(t`Could not open the microphone`, { description: String(error) })
    }
  }

  const isMissing = value !== '' && devices !== null && !devices.some((device) => device.id === value)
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
          className='h-1.5 w-20 overflow-hidden rounded-full bg-muted'
        >
          <span
            className='block h-full rounded-full bg-git-added transition-[width] duration-100'
            style={{ width: `${Math.round(level * 100)}%` }}
          />
        </span>
      )}
      <Select
        value={value === '' ? SYSTEM_DEFAULT : value}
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
                <Trans>Disconnected microphone</Trans>
              </SelectItem>
            ) : null}
            {(devices ?? []).map((device, index) => (
              <SelectItem key={device.id} value={device.id} className='text-[13px]'>
                {device.label || t`Microphone ${index + 1}`}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Button variant='outline' size='sm' onClick={() => void handleTest()}>
        {level === null ? <Trans>Test</Trans> : <Trans>Stop</Trans>}
      </Button>
    </span>
  )
}
