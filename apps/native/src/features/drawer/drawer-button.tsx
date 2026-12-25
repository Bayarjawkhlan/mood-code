import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_INBOX } from '@mood-code/protocol'
import { useNavigation } from 'expo-router'
import { DrawerActions } from 'expo-router/react-navigation'

import { GlassCircleFace } from '@/components/glass'
import { Txt } from '@/components/text'
import { badgeText } from '@/features/inbox/utils'
import { useKnownCapability } from '@/stores/connection'
import { useInbox } from '@/stores/inbox'
import { useTheme } from '@/theme/use-theme'

const BADGE = 18

export function DrawerButton() {
  const theme = useTheme()
  const { t } = useLingui()
  const navigation = useNavigation()
  const hasInbox = useKnownCapability(CAPABILITY_INBOX)
  const count = useInbox((state) => state.inbox?.count ?? 0)
  const badge = hasInbox ? badgeText(count) : null
  return (
    <Pressable
      onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
      accessibilityRole='button'
      accessibilityLabel={badge === null ? t`Open menu` : t`Open menu, Inbox: ${count}`}
      hitSlop={6}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <GlassCircleFace icon='drawer' />
      {badge === null ? null : (
        <View
          pointerEvents='none'
          style={{
            position: 'absolute',
            top: -4,
            right: -4,
            minWidth: BADGE,
            height: BADGE,
            borderRadius: BADGE / 2,
            paddingHorizontal: 5,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.tint
          }}
        >
          <Txt
            maxFontSizeMultiplier={1.4}
            weight='semibold'
            color={theme.onTint}
            style={{ fontSize: 11, lineHeight: 14, fontVariant: ['tabular-nums'] }}
          >
            {badge}
          </Txt>
        </View>
      )}
    </Pressable>
  )
}
