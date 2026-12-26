import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import { CAPABILITY_INBOX, type PushTarget } from '@mood-code/protocol'
import { RequestError } from '@mood-code/protocol/client'
import { router } from 'expo-router'

import { errorMessage, reconnectNow, request } from '@/connection/session'
import { placeOf, pushIdOf } from '@/features/push/step'
import { openJob, openThread } from '@/lib/open-thread'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { useConnection } from '@/stores/connection'

const WAIT_MS = 30_000

let turn = 0

export const wasOpenedByPush = () => turn > 0

function connected() {
  const isConnected = () => useConnection.getState().status.kind === 'connected'
  if (isConnected()) return Promise.resolve(true)
  if (useConnection.getState().status.kind === 'offline') reconnectNow()
  return new Promise<boolean>((resolve) => {
    const finish = (done: boolean) => {
      clearTimeout(timer)
      stop()
      resolve(done)
    }
    const timer = setTimeout(() => finish(false), WAIT_MS)
    const stop = useConnection.subscribe(() => {
      if (isConnected()) finish(true)
    })
  })
}

async function targetOf(id: string): Promise<PushTarget | null> {
  try {
    return (await request({ type: 'openPush', id })).target
  } catch (error) {
    if (error instanceof RequestError && error.code === 'notFound') return null
    throw error
  }
}

function openList() {
  const { hello, desktops } = useConnection.getState()
  router.dismissTo(hello?.capabilities.includes(CAPABILITY_INBOX) ? '/inbox' : '/threads')
  if (desktops.length > 1)
    showToast(
      'success',
      i18n._(msg`Nothing found for that notification`),
      i18n._(msg`It is too old, or it came from another paired computer. Switch to that one in Environments.`)
    )
}

export async function openPushed(data: unknown) {
  const id = pushIdOf(data)
  if (id === null) return
  const mine = ++turn
  if (!(await connected()) || mine !== turn) return
  try {
    const place = placeOf(await targetOf(id))
    if (mine !== turn) return
    switch (place.type) {
      case 'thread':
        return openThread(place.threadId)
      case 'job':
        return openJob(place.jobId)
      case 'jobs':
        return router.dismissTo('/jobs')
      case 'list':
        return openList()
    }
  } catch (error) {
    if (mine === turn) Alert.alert(i18n._(msg`Could not open the notification`), errorMessage(error))
  }
}
