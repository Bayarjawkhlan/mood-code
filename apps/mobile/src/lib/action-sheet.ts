import { ActionSheetIOS, Alert } from 'react-native'

export type SheetAction = { label: string; destructive?: boolean; onPress: () => void }

export function showActions(title: string, actions: Array<SheetAction>, message?: string) {
  if (process.env.EXPO_OS === 'ios') {
    const destructive = actions.findIndex((action) => action.destructive)
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: [...actions.map((action) => action.label), 'Cancel'],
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
    { text: 'Cancel', style: 'cancel' as const }
  ])
}
