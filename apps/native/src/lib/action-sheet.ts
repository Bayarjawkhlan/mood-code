import { ActionSheetIOS, Alert } from 'react-native'

import { msg } from '@lingui/core/macro'

import { i18n } from '@/locales/i18n'

export type SheetAction = { label: string; destructive?: boolean; onPress: () => void }

export function showActions(title: string, actions: SheetAction[], message?: string) {
  const cancel = i18n._(msg`Cancel`)
  if (process.env.EXPO_OS === 'ios') {
    const destructive = actions.findIndex((action) => action.destructive)
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: [...actions.map((action) => action.label), cancel],
        cancelButtonIndex: actions.length,
        destructiveButtonIndex: destructive === -1 ? undefined : destructive
      },
      (index) => actions[index]?.onPress()
    )
    return
  }
  Alert.alert(title, message, [
    ...actions.map((action) => ({
      text: action.label,
      style: action.destructive ? ('destructive' as const) : ('default' as const),
      onPress: action.onPress
    })),
    { text: cancel, style: 'cancel' as const }
  ])
}
