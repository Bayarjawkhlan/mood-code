import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'

import { confirmIdentity } from '@/features/security/confirm-identity'
import { i18n } from '@/locales/i18n'

function warned(title: string, message: string) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: i18n._(msg`Cancel`), style: 'cancel', onPress: () => resolve(false) },
        { text: i18n._(msg`Full access`), style: 'destructive', onPress: () => resolve(true) }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}

export async function confirmFullAccess(title: string, message: string) {
  return (await warned(title, message)) && (await confirmIdentity(i18n._(msg`Allow Full access`)))
}
