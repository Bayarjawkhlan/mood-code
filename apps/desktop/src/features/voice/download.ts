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

export const languageCode = (tag: string | null) => tag?.split(/[-_]/)[0]?.toLowerCase() ?? null

export const canHear = (model: VoiceModelInfo, code: string | null) =>
  code === null || model.languages === null || model.languages.includes(code)

// What a finished download changes. `select` is the model to switch to when the selected one is not on this computer.
export const downloadResult = (id: string, models: Models, selected: string) => {
  const installed = isInstalled(models, id)
  return { installed, select: installed && !isInstalled(models, selected) ? id : null }
}
