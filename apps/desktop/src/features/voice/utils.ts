import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { toast } from 'sonner'
import { VOICE_MODELS } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { formatMegabytes, voiceLanguageCode } from '@/features/settings/utils'
import { i18n, translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { VoiceDownload, VoiceDownloadFailure } from '@/lib/ipc'
import { downloadResult, offeredModel, usableModel } from './download'
import { useVoice } from './store'

const GONE_STATUSES = [401, 403, 404, 410]

export const voiceModelName = (id: string) => {
  const entry = VOICE_MODELS.find((model) => model.id === id)
  return entry ? translate(entry.label) : id
}

export const loadVoiceModels = async () => {
  const models = await ipc.voiceModels()
  useVoice.setState({ models })
  return models
}

export const failureMessage = (failure: VoiceDownloadFailure) => {
  switch (failure.type) {
    case 'connection':
      return t`The connection was lost. Check your internet connection, then try again. The download continues where it stopped.`
    case 'server': {
      const { status } = failure
      if (status < 300) {
        return t`Something on your network, such as a proxy or a sign-in page, answered instead of Hugging Face. Check your connection, then try again.`
      }
      return GONE_STATUSES.includes(status)
        ? t`Hugging Face no longer offers this model (error ${status}). Update Mood Code or pick another model.`
        : t`Hugging Face is not answering properly (error ${status}). Try again in a few minutes.`
    }
    case 'checksum':
      return t`The downloaded file was damaged and has been deleted. Try again to download it from the start.`
    case 'diskFull': {
      const needed = formatMegabytes(failure.needed)
      const free = formatMegabytes(failure.free)
      return t`The download needs ${needed}, but only ${free} is free. Free up space, then try again.`
    }
    case 'storage': {
      const { reason } = failure
      return t`Mood Code could not save the model: ${reason}. Check the disk, then try again.`
    }
  }
}

export const downloadLine = (download: Extract<VoiceDownload, { type: 'running' }>) => {
  const done = formatMegabytes(download.downloaded)
  const total = formatMegabytes(download.total)
  switch (download.phase) {
    case 'downloading':
      return t`Downloading · ${done} of ${total}`
    case 'retrying':
      return t`Connection lost, trying again · ${done} of ${total}`
    case 'checking':
      return t`Checking the download…`
  }
}

export const startVoiceDownload = async (id: string) => {
  try {
    await ipc.voiceModelDownload(id)
  } catch (error) {
    toast.error(t`Could not download the speech model`, { description: String(error) })
  }
}

// The one place that says which model a computer without one gets, for the setup, Settings and every microphone button.
const offeredVoiceModel = () => {
  const { voiceModel, voiceLanguage } = useSettings.getState()
  const { models } = useVoice.getState()
  return offeredModel({ models, selected: voiceModel, locale: i18n.locale, code: voiceLanguageCode(voiceLanguage) })
}

export const useOfferedVoiceModel = () => {
  const { i18n: active } = useLingui()
  const selected = useSettings((state) => state.voiceModel)
  const voiceLanguage = useSettings((state) => state.voiceLanguage)
  const models = useVoice((state) => state.models)

  return offeredModel({ models, selected, locale: active.locale, code: voiceLanguageCode(voiceLanguage) })
}

// Null while no installed model fits; the download of the offered one is then on the way.
export const readyVoiceModel = async () => {
  const { voiceModel, voiceLanguage, update } = useSettings.getState()
  const model = usableModel(await loadVoiceModels(), voiceModel, voiceLanguageCode(voiceLanguage))
  if (model === null) await startVoiceDownload(offeredVoiceModel())
  else if (model.id !== voiceModel) update({ voiceModel: model.id })
  return model
}

export const cancelVoiceDownload = () => {
  ipc
    .voiceDownloadCancel()
    .catch((error: unknown) => toast.error(t`Could not cancel the download`, { description: String(error) }))
}

const finishDownload = async (id: string) => {
  const models = await loadVoiceModels()
  const settings = useSettings.getState()
  const { installed, select } = downloadResult(id, models, settings.voiceModel)
  if (select !== null) settings.update({ voiceModel: select })
  if (installed && useVoice.getState().isNoticeOpen)
    toast.success(t`Speech model ready. Click the microphone to dictate.`)
  useVoice.setState({ isNoticeOpen: false })
}

// Asked of the page, not the store: the notice can be wanted while its composer is on another page or hidden.
const isNoticeShown = () =>
  [...document.querySelectorAll('[data-dictation-notice]')].some((notice) => notice.getClientRects().length > 0)

const followDownload = (download: VoiceDownload) => {
  const previous = useVoice.getState().download
  useVoice.setState({ download })
  if (previous.type !== 'running' || download.type === 'running') return
  if (download.type === 'idle') {
    finishDownload(previous.model).catch((error: unknown) => console.error('Could not check the speech models', error))
    return
  }
  loadVoiceModels().catch((error: unknown) => console.error('Could not check the speech models', error))
  if (isNoticeShown()) return
  toast.error(t`Could not download the speech model`, {
    description: failureMessage(download.failure),
    action: { label: t`Try again`, onClick: () => void startVoiceDownload(download.model) }
  })
}

export const watchVoiceDownload = () => {
  let hasEvent = false
  const unlisten = ipc.onVoiceDownload((download) => {
    hasEvent = true
    followDownload(download)
  })
  unlisten
    .then(() => Promise.all([ipc.voiceDownloadStatus(), loadVoiceModels()]))
    .then(([download]) => {
      if (!hasEvent) useVoice.setState({ download })
    })
    .catch((error: unknown) => console.error('Could not follow speech model downloads', error))
  return () => void unlisten.then((stop) => stop())
}
