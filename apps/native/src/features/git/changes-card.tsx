import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { TurnChanges } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { LineCounts } from '@/features/git/line-counts'
import { scopeParams } from '@/features/git/scopes'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function ChangesCard({ threadId, changes }: { threadId: string; changes: TurnChanges }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { files, added, removed, turn } = changes
  const summary = t`${plural(files, { one: '# file changed', other: '# files changed' })}`

  return (
    <Pressable
      onPress={() =>
        router.push({
          pathname: '/thread/[threadId]/changes',
          params: { threadId, ...scopeParams({ type: 'turn', turn }) }
        })
      }
      accessibilityRole='button'
      accessibilityLabel={`${summary}, +${added} −${removed}`}
      accessibilityHint={t`Shows the changes of this turn`}
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 12,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: pressed ? theme.selected : 'transparent'
      })}
    >
      <Icon name='changes' size={15} color={theme.textSecondary} />
      <Txt variant='small' tone='secondary' numberOfLines={1} style={{ flexShrink: 1 }}>
        {summary}
      </Txt>
      <LineCounts added={added} removed={removed} />
      <View style={{ flex: 1 }} />
      <Icon name='chevronRight' size={11} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}
