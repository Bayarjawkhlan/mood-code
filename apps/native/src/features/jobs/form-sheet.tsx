import type { ReactNode } from 'react'

import { ScrollView, View } from 'react-native'

import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { CancelHeader } from '@/features/jobs/sheet'

export function FormSheet({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      keyboardShouldPersistTaps='handled'
      keyboardDismissMode='interactive'
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <CancelHeader title={title} />
      {children}
      <View style={{ paddingHorizontal: 17, paddingTop: 22, gap: 2 }}>{footer}</View>
    </ScrollView>
  )
}
