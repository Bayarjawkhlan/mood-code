import { ActionSheetIOS, Alert } from 'react-native'

import { msg } from '@lingui/core/macro'

import { heldAct } from '@/lib/ask-first'
import { i18n } from '@/locales/i18n'

export type SheetAction = { label: string; destructive?: boolean; onPress: () => void }

export function showActions(title: string, actions: SheetAction[], message?: string) {
  const cancel = i18n._(msg`Cancel`)
  const choose = heldAct((index: number) => actions[index]?.onPress())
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
      (index) => {
        if (index < actions.length) choose(index)
      }
    )
    return
  }
  Alert.alert(title, message, [
    ...actions.map((action, index) => ({
      text: action.label,
      style: action.destructive ? ('destructive' as const) : ('default' as const),
      onPress: () => choose(index)
    })),
    { text: cancel, style: 'cancel' as const }
  ])
}
