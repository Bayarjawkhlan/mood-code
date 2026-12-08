import type { ServerSettingsView } from '@mood-code/protocol'
import { create } from 'zustand'

type ServerSettingsState = { settings: ServerSettingsView | null }

export const useServerSettings = create<ServerSettingsState>(() => ({ settings: null }))

export function setServerSettings(settings: ServerSettingsView | null) {
  useServerSettings.setState({ settings })
}
