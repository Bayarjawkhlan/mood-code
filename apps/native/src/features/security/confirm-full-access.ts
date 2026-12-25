import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'

import { confirmIdentity } from '@/features/security/confirm-identity'
import { i18n } from '@/locales/i18n'

function warned(title: string, message: string, yes: string) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: i18n._(msg`Cancel`), style: 'cancel', onPress: () => resolve(false) },
        { text: yes, style: 'destructive', onPress: () => resolve(true) }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}

export async function confirmFullAccess(title: string, message: string, yes = i18n._(msg`Full access`)) {
  return (await warned(title, message, yes)) && (await confirmIdentity(i18n._(msg`Allow Full access`)))
}
