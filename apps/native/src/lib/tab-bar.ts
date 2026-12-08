// Native tab bars float over the screens and the safe-area inset leaves them out, so floating buttons clear them by hand.
export const TAB_BAR_HEIGHT = process.env.EXPO_OS === 'ios' ? 62 : 80
