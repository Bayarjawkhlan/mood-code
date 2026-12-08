import { Platform } from 'react-native'

import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular'
import { DMSans_500Medium } from '@expo-google-fonts/dm-sans/500Medium'
import { DMSans_600SemiBold } from '@expo-google-fonts/dm-sans/600SemiBold'
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold'

export const FONT_ASSETS = { DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold, DMSans_700Bold }

export const FONTS = {
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  semibold: 'DMSans_600SemiBold',
  bold: 'DMSans_700Bold',
  mono: Platform.select({ ios: 'Menlo', default: 'monospace' })
} as const

export type FontWeight = Exclude<keyof typeof FONTS, 'mono'>
