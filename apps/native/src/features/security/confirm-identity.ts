import { useEffect, useState } from 'react'

import { Alert, AppState } from 'react-native'

import { msg } from '@lingui/core/macro'
import * as LocalAuthentication from 'expo-local-authentication'

import { needsCheck } from '@/features/security/utils'
import { tellDropped } from '@/lib/ask-first'
import { holdAct } from '@/lib/held-act'
import { i18n } from '@/locales/i18n'
import { useConnection } from '@/stores/connection'

let passedAt: number | null = null

async function hasLock() {
  return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE
}

export async function confirmIdentity(reason: string, { force = false }: { force?: boolean } = {}) {
  const { identityAsk } = useConnection.getState().settings
  if (!force && !needsCheck(identityAsk, passedAt, Date.now())) return true
  const isSame = holdAct()
  const kept = () => {
    if (!isSame()) tellDropped()
    return isSame()
  }
  try {
    if (!(await hasLock())) return kept()
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason,
      cancelLabel: i18n._(msg`Cancel`)
    })
    if (result.success) {
      passedAt = Date.now()
      return kept()
    }
    if (result.error === 'user_cancel' || result.error === 'system_cancel' || result.error === 'app_cancel')
      return false
  } catch {
    // Reported below, as a check that failed.
  }
  Alert.alert(i18n._(msg`Could not check that it’s you`), i18n._(msg`Nothing was changed. Try again.`))
  return false
}

export function useHasLock() {
  const [locked, setLocked] = useState<boolean | null>(null)
  useEffect(() => {
    const read = () => void hasLock().then(setLocked, () => setLocked(null))
    read()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') read()
    })
    return () => subscription.remove()
  }, [])
  return locked
}
