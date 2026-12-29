import { useEffect } from 'react'

import { View } from 'react-native'

import { VideoView, useVideoPlayer } from 'expo-video'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useHeaderInset } from '@/components/screen-header'
import { Txt } from '@/components/text'

type Props = { uri: string; name: string; isAudio: boolean; onFail: () => void }

export function MediaViewer({ uri, name, isAudio, onFail }: Props) {
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const player = useVideoPlayer(uri)

  useEffect(() => {
    const subscription = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') onFail()
    })
    return () => subscription.remove()
  }, [player, onFail])

  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 16, paddingTop: headerInset, paddingBottom: insets.bottom }}>
      {isAudio ? (
        <Txt variant='meta' tone='secondary' style={{ textAlign: 'center' }}>
          {name}
        </Txt>
      ) : null}
      <VideoView
        player={player}
        accessibilityLabel={name}
        contentFit='contain'
        style={isAudio ? { height: 160 } : { flex: 1 }}
      />
    </View>
  )
}
