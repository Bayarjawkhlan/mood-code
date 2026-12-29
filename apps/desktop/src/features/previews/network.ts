import { create } from 'zustand'
import { ipc } from '@/lib/ipc'

type PageNetwork = { tokens: Readonly<Record<string, string>> }

// Pages the user let load things from the internet. Rust checks the token, and both forget it when the app ends.
export const usePageNetwork = create<PageNetwork>()(() => ({ tokens: {} }))

export const allowPageNetwork = async (path: string) => {
  const token = await ipc.previewAllowNetwork(path)
  usePageNetwork.setState(({ tokens }) => ({ tokens: { ...tokens, [path]: token } }))
}
