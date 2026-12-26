import { create } from 'zustand'

export type PushPermission = 'granted' | 'refused' | 'open'

type PushState = {
  // Null until the phone's own setting was read.
  permission: PushPermission | null
  error: string | null
  // The desktop that is registered now; null while none is.
  registeredWith: string | null
}

export const usePush = create<PushState>(() => ({ permission: null, error: null, registeredWith: null }))
