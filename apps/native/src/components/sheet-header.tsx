import type { ReactNode } from 'react'

import { View } from 'react-native'

import { Txt } from '@/components/text'

export function SheetHeader({ title, left, right }: { title: string; left?: ReactNode; right?: ReactNode }) {
  return (
    <View style={{ height: 76, paddingTop: 14, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
      <View style={{ width: 96, alignItems: 'flex-start' }}>{left}</View>
      <Txt
        variant='navTitle'
        weight='semibold'
        numberOfLines={1}
        accessibilityRole='header'
        style={{ flex: 1, textAlign: 'center', fontSize: 18 }}
      >
        {title}
      </Txt>
      <View style={{ width: 96, alignItems: 'flex-end' }}>{right}</View>
    </View>
  )
}
