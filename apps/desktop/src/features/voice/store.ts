import { create } from 'zustand'
import type { VoiceDownload, VoiceModelInfo } from '@/lib/ipc'

type VoiceStore = {
  models: Array<VoiceModelInfo> | null
  download: VoiceDownload
  isNoticeOpen: boolean
}

export const useVoice = create<VoiceStore>()(() => ({
  models: null,
  download: { type: 'idle' },
  isNoticeOpen: false
}))
