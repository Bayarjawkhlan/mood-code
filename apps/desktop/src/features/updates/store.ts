import { create } from 'zustand'

import type { AppAbout } from '@/lib/ipc'

import type { UpdateStatus } from './types'

type UpdatesStore = {
  about: AppAbout | null
  status: UpdateStatus
  lastCheckedAt: number | null
}

export const useUpdates = create<UpdatesStore>()(() => ({
  about: null,
  status: { kind: 'idle' },
  lastCheckedAt: null
}))
