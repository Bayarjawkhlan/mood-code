import { createContext, useContext } from 'react'

import { useColorScheme } from 'react-native'

import { DEFAULT_THEME_FAMILY, type ThemeFamilyId } from '@mood-code/themes'

import type { Palette } from '@/theme/palette'
import { paletteFor } from '@/theme/themes'

export const ThemeFamilyContext = createContext<ThemeFamilyId>(DEFAULT_THEME_FAMILY)

export function useTheme(): Palette {
  const family = useContext(ThemeFamilyContext)
  return paletteFor(family, useColorScheme() === 'dark' ? 'dark' : 'light')
}
