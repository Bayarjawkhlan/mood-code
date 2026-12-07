import { useColorScheme } from 'react-native'

import { PALETTES, type Palette } from '@/theme/palette'

export function useTheme(): Palette {
  return useColorScheme() === 'dark' ? PALETTES.dark : PALETTES.light
}
