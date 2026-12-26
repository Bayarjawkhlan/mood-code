import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'

import { holdAct } from '@/lib/held-act'
import { i18n } from '@/locales/i18n'

export function tellDropped() {
  Alert.alert(
    i18n._(msg`Nothing was done`),
    i18n._(msg`What you answered was for a computer that this phone no longer uses.`)
  )
}

export function heldAct<A extends unknown[]>(act: (...args: A) => void) {
  const isSame = holdAct()
  return (...args: A) => (isSame() ? act(...args) : tellDropped())
}

type Question = { title: string; message: string; yes: string; destructive?: boolean }

export function askFirst({ title, message, yes, destructive = false }: Question) {
  const isSame = holdAct()
  return new Promise<boolean>((resolve) => {
    const agree = () => {
      if (!isSame()) tellDropped()
      resolve(isSame())
    }
    Alert.alert(
      title,
      message,
      [
        { text: i18n._(msg`Cancel`), style: 'cancel', onPress: () => resolve(false) },
        { text: yes, style: destructive ? 'destructive' : 'default', onPress: agree }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}
