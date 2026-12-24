import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { DictationOutcome, RecordingRefusal } from '@/lib/ipc'

// What the web view called a microphone when it still did the recording: a hash, never a name.
const WEB_DEVICE_ID = /^[0-9a-f]{32,}$/i

export const isWebDeviceId = (saved: string) => WEB_DEVICE_ID.test(saved)

// Chromium adds the USB ids, "Yeti (046d:0ab7)", and some systems put the name inside a longer one.
export const findMicrophone = (label: string, names: ReadonlyArray<string>) => {
  const plain = label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '').trim()
  if (plain === '') return undefined
  return names.find((name) => name === plain) ?? names.find((name) => name.includes(plain) || plain.includes(name))
}

const webDeviceLabel = async (id: string) => {
  const devices = await navigator.mediaDevices.enumerateDevices()
  const known = devices.find((device) => device.deviceId === id)?.label ?? ''
  if (known !== '') return known
  // The page only sees names while it holds a microphone open.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id } } })
  const label = stream.getAudioTracks()[0]?.label ?? ''
  for (const track of stream.getTracks()) track.stop()
  return label
}

// The chosen microphone's name, '' for the system's default. A choice from an older version is looked up once; while that
// microphone is not connected the old id stays saved.
export const chosenMicrophone = async () => {
  const saved = useSettings.getState().voiceMicrophone
  if (!isWebDeviceId(saved)) return saved
  try {
    const permissions = await ipc.permissionsList()
    const isAllowed = permissions.some(({ id, status }) => id === 'microphone' && status !== 'notAsked')
    const name = isAllowed ? findMicrophone(await webDeviceLabel(saved), await ipc.voiceMicrophones()) : undefined
    if (name === undefined) return saved
    useSettings.getState().update({ voiceMicrophone: name })
    return name
  } catch (error) {
    console.error('Could not find the microphone chosen earlier', error)
    return saved
  }
}

const openMicrophoneSettings = () => {
  ipc
    .permissionOpenSettings('microphone')
    .catch((error: unknown) => toast.error(t`Could not open the system settings`, { description: String(error) }))
}

export const showOutcome = (outcome: DictationOutcome) => {
  switch (outcome) {
    case 'text':
      return
    case 'tooShort':
      toast(t`The recording was too short. Click the microphone, speak, then click it again.`)
      return
    case 'noSound':
      toast.error(t`The microphone recorded no sound`, {
        description: t`Check that it is not muted, or pick another one in Settings → Voice.`
      })
      return
    case 'noSpeech':
      toast(t`No speech was heard.`)
  }
}

export const showRefusal = (reason: RecordingRefusal) => {
  switch (reason) {
    case 'notAllowed':
      toast.error(t`Mood Code is not allowed to use the microphone`, {
        description: t`Allow it in the system settings, then try again.`,
        action: { label: t`Open settings`, onClick: openMicrophoneSettings }
      })
      return
    case 'noMicrophone':
      toast.error(t`No microphone is connected`, { description: t`Connect one, then try again.` })
      return
    case 'microphoneBusy':
      toast.error(t`Could not open the microphone`, {
        description: t`Another app may be using it. Close that app or pick another microphone in Settings → Voice.`
      })
      return
    case 'alreadyRecording':
      toast.error(t`A dictation is already recording`, {
        description: t`Stop it in the other message box or window first.`
      })
  }
}

export const showDictationError = (error: unknown) => {
  const reason = error instanceof Error ? error.message : String(error)
  toast.error(t`Dictation failed: ${reason}`)
}
