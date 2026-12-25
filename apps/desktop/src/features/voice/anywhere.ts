import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { create } from 'zustand'
import { insertDictatedAt } from '@/features/composer/utils'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { AnywhereConfig, AnywhereInfo } from '@/lib/ipc'
import { dictationSettings } from './dictation'
import { chosenMicrophone } from './microphone'
import { readyVoiceModel } from './utils'

type AnywhereStore = {
  info: AnywhereInfo | null
  // The key is let go of while a new one is recorded, or pressing it would start a dictation.
  isRecordingKey: boolean
  tries: number
}

export const useAnywhere = create<AnywhereStore>()(() => ({ info: null, isRecordingKey: false, tries: 0 }))

const anywhereConfig = async (): Promise<AnywhereConfig | null> => {
  const settings = useSettings.getState()
  if (!settings.voiceAnywhere || useAnywhere.getState().isRecordingKey) return null
  return {
    key: settings.voiceAnywhereKey === 'default' ? null : settings.voiceAnywhereKey,
    locale: i18n.locale,
    reducedMotion: settings.motion === 'reduced',
    dictation: dictationSettings(await chosenMicrophone())
  }
}

const loadInfo = () =>
  ipc.dictateAnywhereInfo().then(
    (info) => useAnywhere.setState({ info }),
    (error: unknown) => console.error('Could not read the state of dictate anywhere', error)
  )

export const retryDictateAnywhere = () => useAnywhere.setState(({ tries }) => ({ tries: tries + 1 }))

// Rust runs it alone, because no window may be awake, so it gets everything it needs ahead of time.
export const watchDictateAnywhere = () => {
  let sent = ''
  let queue = Promise.resolve()
  const send = async () => {
    const config = await anywhereConfig()
    const next = JSON.stringify([config, useAnywhere.getState().tries])
    if (next === sent) return
    sent = next
    await ipc.dictateAnywhereSet(config)
  }
  const sync = () => {
    queue = queue.then(send).catch((error: unknown) => {
      sent = ''
      toast.error(t`Could not set up dictate anywhere`, { description: String(error) })
    })
  }
  const stops = [
    useSettings.subscribe(sync),
    useWorkspace.subscribe((state, previous) => {
      if (state.projects !== previous.projects) sync()
    }),
    useAnywhere.subscribe((state, previous) => {
      if (state.isRecordingKey !== previous.isRecordingKey || state.tries !== previous.tries) sync()
    }),
    i18n.on('change', sync)
  ]
  const unlisten = Promise.all([
    ipc.onDictateAnywhereStatus(() => void loadInfo()),
    ipc.onDictateAnywhereNoModel(() => {
      readyVoiceModel().catch((error: unknown) =>
        toast.error(t`Could not check the speech models`, { description: String(error) })
      )
    })
  ])
  void loadInfo()
  sync()
  return () => {
    for (const stop of stops) stop()
    void unlisten.then((all) => {
      for (const stop of all) stop()
    })
  }
}

// In every window: Rust asks the one in front whether its message box takes the text.
export const watchDictatedText = () =>
  ipc.onDictatedText(({ id, text }) => {
    const isTaken = document.hasFocus() && insertDictatedAt(document.activeElement, text)
    ipc
      .dictatedTextTaken(id, isTaken)
      .catch((error: unknown) => console.error('Could not answer for a dictated text', error))
  })
