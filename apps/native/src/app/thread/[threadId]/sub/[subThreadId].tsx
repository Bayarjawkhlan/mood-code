import { useEffect } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ScreenHeader } from '@/components/screen-header'
import { loadTail, unwatchThread, watchThread } from '@/connection/sync'
import { TranscriptList } from '@/features/chat/transcript-list'
import { useActiveDesktop } from '@/stores/connection'
import { useDetail } from '@/stores/transcripts'
import { useTheme } from '@/theme/use-theme'

export default function SubThreadScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const params = useLocalSearchParams<{ threadId: string; subThreadId: string; title?: string }>()
  const { threadId, subThreadId } = params
  const desktop = useActiveDesktop()
  const detail = useDetail(threadId)

  useEffect(() => {
    watchThread(threadId)
    void loadTail(threadId, subThreadId)
    return () => unwatchThread(threadId)
  }, [threadId, subThreadId])

  const running = detail.subThreads.some((sub) => sub.id === subThreadId && sub.status === 'running')
  const subtitle = [t`Sub-thread`, desktop?.machineName].filter(Boolean).join(' · ')

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <TranscriptList
        threadId={threadId}
        subThreadId={subThreadId}
        running={running}
        since={null}
        bottomSpace={insets.bottom + 16}
      />
      <ScreenHeader title={params.title ?? t`Sub-thread`} subtitle={subtitle} />
    </View>
  )
}
