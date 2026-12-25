import { Image, Pressable } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import Animated from 'react-native-reanimated'

import { Icon } from '@/components/icon'
import { appear, disappear, reflow } from '@/lib/motion'
import type { PickedImage } from '@/lib/pick-images'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function Thumbnail({ image, onRemove }: { image: PickedImage; onRemove: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const name = image.name
  return (
    <Animated.View entering={appear} exiting={disappear} layout={reflow} style={{ paddingTop: 6, paddingRight: 6 }}>
      <Image
        source={{ uri: image.uri }}
        accessibilityIgnoresInvertColors
        style={{ width: 58, height: 58, borderRadius: RADIUS, backgroundColor: theme.selected }}
      />
      <Pressable
        onPress={onRemove}
        accessibilityRole='button'
        accessibilityLabel={t`Remove ${name}`}
        hitSlop={8}
        style={{ position: 'absolute', top: 0, right: 0 }}
      >
        <Icon name='xCircleFill' size={20} color={theme.textSecondary} />
      </Pressable>
    </Animated.View>
  )
}
