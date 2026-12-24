import { t } from '@lingui/core/macro'
import { useState } from 'react'
import { useSettings } from '@/features/settings/store'
import { voiceLanguageCode } from '@/features/settings/utils'
import { useWorkspace } from '@/features/workspace/store'
import { i18n } from '@/lib/i18n'
import type { DictationOptions } from '@/lib/ipc'
import { canHear, downloadFraction, isMicWaiting } from './download'
import { chosenMicrophone } from './microphone'
import { createDictationRunner } from './runner'
import type { Activity, DictationListener, DictationRunner, RunnerState } from './runner'
import { useVoice } from './store'
import { loadVoiceModels, offeredVoiceModel, startVoiceDownload, voiceModelName } from './utils'

export type DictationState = Activity | 'downloading'

export type Dictation = Omit<DictationRunner, 'start'> & {
  state: DictationState
  // Something waits for the last words, such as sending the message.
  isFinishing: boolean
  progress: number
  start: (listener: DictationListener) => Promise<void>
}

export const dictationSettings = (microphone: string): DictationOptions => {
  const settings = useSettings.getState()
  return {
    microphone,
    silenceSeconds: settings.voiceSilenceStop === 'never' ? null : Number(settings.voiceSilenceStop),
    model: settings.voiceModel,
    language: voiceLanguageCode(settings.voiceLanguage),
    useGpu: settings.voiceUseGpu,
    keepLoadedMinutes: settings.voiceKeepLoaded === 'always' ? null : Number(settings.voiceKeepLoaded),
    removeFillers: settings.voiceRemoveFillers,
    terms: settings.voiceDictionary,
    projects: useWorkspace.getState().projects.map((project) => project.name)
  }
}

// Null while the model is still missing; its download is then on the way.
const dictationOptions = async (): Promise<DictationOptions | null> => {
  const settings = useSettings.getState()
  const model = (await loadVoiceModels()).find((entry) => entry.id === settings.voiceModel)
  if (!model?.installed) {
    useVoice.setState({ isNoticeOpen: true })
    await startVoiceDownload(offeredVoiceModel())
    return null
  }
  const code = voiceLanguageCode(settings.voiceLanguage)
  if (code !== null && !canHear(model, code)) {
    const name = voiceModelName(model.id)
    const language = new Intl.DisplayNames([i18n.locale], { type: 'language' }).of(code) ?? code
    throw new Error(t`${name} can’t hear ${language}. Pick another model or language in Settings → Voice.`)
  }
  return dictationSettings(await chosenMicrophone())
}

export const useDictation = (): Dictation => {
  const selected = useSettings((state) => state.voiceModel)
  const isWaiting = useVoice((state) => isMicWaiting(state.download, state.models, selected))
  const progress = useVoice((state) => downloadFraction(state.download))

  const [{ activity, isFinishing }, setState] = useState<RunnerState>({ activity: 'idle', isFinishing: false })
  const [runner] = useState(() => createDictationRunner(setState))

  const start = async (listener: DictationListener) => {
    if (activity === 'idle' && isWaiting) {
      useVoice.setState((state) => ({ isNoticeOpen: !state.isNoticeOpen }))
      listener.onEnd('')
      return
    }
    await runner.start(dictationOptions, listener)
  }

  return {
    ...runner,
    state: activity === 'idle' && isWaiting ? 'downloading' : activity,
    isFinishing,
    progress,
    start
  }
}
