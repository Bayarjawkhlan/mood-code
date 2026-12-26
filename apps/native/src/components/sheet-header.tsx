import type { ReactNode } from 'react'

import { View } from 'react-native'

import { Txt } from '@/components/text'

export function SheetHeader({ title, left, right }: { title: string; left?: ReactNode; right?: ReactNode }) {
  const side = right ? 96 : 52
  return (
    <View style={{ height: 76, paddingTop: 14, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
      <View style={{ width: side, alignItems: 'flex-start' }}>{left}</View>
      <Txt
        variant='navTitle'
        weight='semibold'
        numberOfLines={1}
        maxFontSizeMultiplier={1.4}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        accessibilityRole='header'
        style={{ flex: 1, textAlign: 'center', fontSize: 18 }}
      >
        {title}
      </Txt>
      <View style={{ width: side, alignItems: 'flex-end' }}>{right}</View>
    </View>
  )
}
