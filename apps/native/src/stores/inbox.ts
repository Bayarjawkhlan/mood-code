import type { InboxView } from '@mood-code/protocol'
import { create } from 'zustand'

type InboxState = { inbox: InboxView | null }

export const useInbox = create<InboxState>(() => ({ inbox: null }))

export function setInbox(inbox: InboxView) {
  useInbox.setState({ inbox })
}

export function resetInbox() {
  useInbox.setState({ inbox: null })
}
