import { DEFAULT_VOICE_MODEL } from '@/features/settings/constants'
import type { VoiceDownload, VoiceModelInfo } from '@/lib/ipc'

type Models = ReadonlyArray<VoiceModelInfo> | null

const isInstalled = (models: Models, id: string) => models?.some((model) => model.id === id && model.installed) ?? false

export const downloadOf = (download: VoiceDownload, id: string) =>
  download.type !== 'idle' && download.model === id ? download : null

export const downloadFraction = (download: VoiceDownload) =>
  download.type === 'running' && download.total > 0 ? Math.min(1, download.downloaded / download.total) : 0

// Any running download counts: with nothing to dictate with, the model that arrives first becomes the selected one.
export const isMicWaiting = (download: VoiceDownload, models: Models, selected: string) =>
  download.type === 'running' && !isInstalled(models, selected)

export const canHear = (model: VoiceModelInfo, code: string | null) =>
  code === null || model.languages === null || model.languages.includes(code)

// The selected model when it is on this computer, else another one here that hears the language.
export const usableModel = (models: ReadonlyArray<VoiceModelInfo>, selected: string, code: string | null) =>
  models.find((model) => model.id === selected && model.installed) ??
  models.find((model) => model.installed && canHear(model, code)) ??
  null

// Best first: 9% word errors against 17% for Whisper Base in our own test.
const RECOMMENDED = ['parakeet-tdt-v2', 'parakeet-tdt-v3', DEFAULT_VOICE_MODEL]

type Offer = { models: Models; selected: string; locale: string; code: string | null }

// The model to download while there is none. The default one is what the setting holds until somebody picks a model, and
// the list leaves out what cannot run on this computer. Without a dictation language, a model for one is no choice.
export const offeredModel = ({ models, selected, locale, code }: Offer) => {
  if (models === null || selected !== DEFAULT_VOICE_MODEL || isInstalled(models, selected)) return selected
  const hears = (model: VoiceModelInfo) =>
    canHear(model, locale) && canHear(model, code) && (code !== null || model.languages?.length !== 1)
  return RECOMMENDED.find((id) => models.some((model) => model.id === id && hears(model))) ?? selected
}

// What a finished download changes. `select` is the model to switch to when the selected one is not on this computer.
export const downloadResult = (id: string, models: Models, selected: string) => {
  const installed = isInstalled(models, id)
  return { installed, select: installed && !isInstalled(models, selected) ? id : null }
}
