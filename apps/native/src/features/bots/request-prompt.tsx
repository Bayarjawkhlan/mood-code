import { useState } from 'react'

import { Linking, Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { PromptRequestView } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { AskedLine } from '@/features/bots/asked-line'
import { isOwnRequest, webLink } from '@/features/bots/utils'
import type { UserItem } from '@/features/chat/utils'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const FOLDED_LINES = 12
const FOLDS_FROM_CHARS = 500

type Props = { item: UserItem; request: PromptRequestView; onHold?: (item: UserItem) => void }

export function RequestPrompt({ item, request, onHold }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const text = request.text ?? item.text
  const folds = text.length > FOLDS_FROM_CHARS || text.split('\n').length > FOLDED_LINES
  const link = webLink(request.url)
  const { trigger, requester, reference } = request
  const via = requester !== null && trigger !== null ? t`Through the trigger “${trigger}”` : null
  return (
    <View style={isOwnRequest(request) ? { paddingLeft: 24 } : { paddingRight: 24 }}>
      <Pressable
        onLongPress={onHold ? () => onHold(item) : undefined}
        disabled={!onHold}
        accessibilityHint={onHold ? t`Hold for actions` : undefined}
        style={({ pressed }) => ({
          backgroundColor: pressed ? theme.selected : theme.surfaceGroup,
          borderRadius: RADIUS,
          borderWidth: HAIRLINE,
          borderColor: theme.line2,
          paddingHorizontal: 14,
          paddingVertical: 12,
          gap: 8
        })}
      >
        <AskedLine request={request} access={request.access} />
        {via ? (
          <Txt variant='caption' tone='secondary' showsHidden>
            {via}
          </Txt>
        ) : null}
        <Txt variant='chat' showsHidden selectable={!onHold} numberOfLines={folds && !open ? FOLDED_LINES : undefined}>
          {text}
        </Txt>
        {folds ? (
          <Pressable
            onPress={() => setOpen(!open)}
            hitSlop={12}
            accessibilityRole='button'
            style={({ pressed }) => ({ alignSelf: 'flex-start', opacity: pressed ? 0.6 : 1 })}
          >
            <Txt variant='meta' weight='medium' tone='tint'>
              {open ? t`Show less` : t`Show all`}
            </Txt>
          </Pressable>
        ) : null}
        {reference ? (
          <Pressable
            onPress={link ? () => void Linking.openURL(link) : undefined}
            disabled={!link}
            hitSlop={12}
            accessibilityRole={link ? 'link' : undefined}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              alignSelf: 'flex-start',
              opacity: pressed ? 0.6 : 1
            })}
          >
            {link ? <Icon name='link' size={12} color={theme.tint} /> : null}
            <Txt variant='caption' mono showsHidden numberOfLines={1} color={link ? theme.tint : theme.textSecondary}>
              {reference}
            </Txt>
          </Pressable>
        ) : null}
      </Pressable>
    </View>
  )
}
