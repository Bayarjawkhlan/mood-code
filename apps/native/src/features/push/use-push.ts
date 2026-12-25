import { useEffect } from 'react'

import { AppState } from 'react-native'

import { CAN_PUSH, listen } from '@/features/push/notifications'
import { openPushed } from '@/features/push/open'
import { forgetToken, stopPush, syncPush } from '@/features/push/register'
import { useConnection } from '@/stores/connection'

let listening = false

// Runs once the navigation is mounted, because a tap that started the app opens a screen.
export function usePushNotifications() {
  const hello = useConnection((state) => state.hello)
  const push = useConnection((state) => state.settings.push)
  const approvals = useConnection((state) => state.settings.alertApprovals)
  const finished = useConnection((state) => state.settings.alertFinished)
  const failed = useConnection((state) => state.settings.alertFailed)
  const limit = useConnection((state) => state.settings.alertLimit)

  useEffect(() => {
    if (!CAN_PUSH || listening) return
    listening = true
    void listen({
      onToken: () => {
        forgetToken()
        void syncPush()
      },
      onTap: (data) => void openPushed(data)
    })
    AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncPush()
    })
    useConnection.subscribe(({ desktops }, before) => {
      if (desktops.length === 0 && before.desktops.length > 0) stopPush()
    })
  }, [])

  useEffect(() => {
    void syncPush()
  }, [hello, push, approvals, finished, failed, limit])
}
