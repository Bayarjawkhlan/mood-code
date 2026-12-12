import { Fragment, memo } from 'react'

import { Pressable, View, type ViewStyle } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { SubThreadStatus, SubThreadView } from '@mood-code/protocol'
import Animated from 'react-native-reanimated'

import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { SUB_STATUS, openSubThread } from '@/features/chat/chat-item'
import {
  type SubagentItem,
  subagentCountText,
  subagentCounts,
  subagentElapsed,
  subagentGroupElapsed,
  subagentGroupLabel,
  subagentsLabel
} from '@/features/chat/utils'
import { appear } from '@/lib/motion'
import { duration } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { RADIUS } from '@/theme/identity'
import type { Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

const MAX_AVATARS = 3
const AVATAR = 26

function statusColor(theme: Palette, status: SubThreadStatus) {
  switch (status) {
    case 'running':
      return theme.working
    case 'done':
      return theme.success
    case 'failed':
      return theme.danger
    case 'stopped':
      return theme.textTertiary
  }
}

function textColor(theme: Palette, status: SubThreadStatus) {
  if (status === 'running') return theme.working
  return status === 'failed' ? theme.danger : theme.textSecondary
}

function Avatar({ agent, status, style }: { agent: string; status: SubThreadStatus; style?: ViewStyle }) {
  const theme = useTheme()
  const claude = agent.toLowerCase().includes('claude')
  return (
    <View
      style={{
        width: AVATAR,
        height: AVATAR,
        borderRadius: AVATAR / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.selected,
        borderWidth: 2,
        borderColor: theme.surfaceGroup,
        ...style
      }}
    >
      <Icon
        name={claude ? 'asterisk' : 'globe'}
        size={12}
        color={claude ? theme.brandClaude : theme.brandCodex}
        weight='bold'
      />
      <View
        style={{
          position: 'absolute',
          top: -2,
          right: -2,
          width: 9,
          height: 9,
          borderRadius: 4.5,
          borderWidth: 1.5,
          borderColor: theme.surfaceGroup,
          backgroundColor: statusColor(theme, status)
        }}
      />
    </View>
  )
}

function Entry({
  threadId,
  agent,
  member,
  view,
  now
}: {
  threadId: string
  agent: string
  member: SubagentItem
  view: SubThreadView | undefined
  now: number
}) {
  const theme = useTheme()
  const { t } = useLingui()
  const time = subagentElapsed(member.status, view, now)
  const title = member.title
  const status = t(SUB_STATUS[member.status])
  const shownTime = time === null ? null : duration(t, time)
  return (
    <Pressable
      onPress={() => openSubThread(threadId, member)}
      accessibilityRole='button'
      accessibilityLabel={shownTime === null ? t`${title}, ${status}` : t`${title}, ${status}, ${shownTime}`}
      accessibilityHint={t`Opens the sub-thread`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: RADIUS,
        backgroundColor: pressed ? theme.selected : 'transparent'
      })}
    >
      <Avatar agent={agent} status={member.status} />
      <View style={{ flex: 1, gap: 1 }}>
        <Txt variant='small' weight='medium' numberOfLines={1}>
          {member.title}
        </Txt>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {member.status === 'running' ? <StatusRing state='working' decorative size={11} /> : null}
          <Txt variant='caption' color={textColor(theme, member.status)}>
            {status}
          </Txt>
        </View>
      </View>
      {shownTime === null ? null : (
        <Txt variant='caption' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
          {shownTime}
        </Txt>
      )}
      <Icon name='chevronRight' size={12} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}

type Props = {
  id: string
  threadId: string
  agent: string
  members: SubagentItem[]
  views: ReadonlyMap<string, SubThreadView>
  open: boolean
  onToggle: (id: string) => void
}

export const SubagentGroup = memo(function SubagentGroup({
  id,
  threadId,
  agent,
  members,
  views,
  open,
  onToggle
}: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const running = members.some((member) => member.status === 'running')
  const now = useNow(running ? 1000 : 60_000)
  const time = subagentGroupElapsed(members, views, now)
  const counts = subagentCounts(members)
  const extra = members.length - MAX_AVATARS
  const shown = members.slice(0, MAX_AVATARS).reverse()
  return (
    <View style={{ borderRadius: RADIUS, backgroundColor: theme.surfaceGroup }}>
      <Pressable
        onPress={() => onToggle(id)}
        accessibilityRole='button'
        accessibilityLabel={subagentGroupLabel(t, members)}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 14,
          paddingVertical: 11,
          opacity: pressed ? 0.6 : 1
        })}
      >
        {/* Painted right to left so each avatar, and its status dot, sits over the one after it. */}
        <View style={{ flexDirection: 'row-reverse', alignItems: 'center' }}>
          {extra > 0 ? (
            <View
              style={{
                height: AVATAR,
                minWidth: AVATAR,
                paddingHorizontal: 4,
                borderRadius: AVATAR / 2,
                marginLeft: -8,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: theme.selected,
                borderWidth: 2,
                borderColor: theme.surfaceGroup
              }}
            >
              <Txt variant='caption' weight='semibold' tone='secondary' style={{ fontSize: 11 }}>
                +{extra}
              </Txt>
            </View>
          ) : null}
          {shown.map((member, index) => (
            <Avatar
              key={member.id}
              agent={agent}
              status={member.status}
              style={{ marginLeft: index < shown.length - 1 ? -8 : 0 }}
            />
          ))}
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Txt weight='medium' numberOfLines={1}>
            {subagentsLabel(t, members.length)}
          </Txt>
          <Txt variant='caption' tone='secondary' numberOfLines={1}>
            {counts.map(({ status, count }, index) => (
              <Fragment key={status}>
                {index > 0 ? ' · ' : null}
                <Txt variant='caption' color={textColor(theme, status)}>
                  {subagentCountText(t, status, count)}
                </Txt>
              </Fragment>
            ))}
          </Txt>
        </View>
        {time === null ? null : (
          <Txt variant='caption' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
            {duration(t, time)}
          </Txt>
        )}
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={12} color={theme.chevron} weight='semibold' />
      </Pressable>
      {open ? (
        <Animated.View
          entering={appear}
          style={{
            borderTopWidth: 1,
            borderTopColor: theme.separator,
            paddingHorizontal: 4,
            paddingVertical: 4
          }}
        >
          {members.map((member) => (
            <Entry
              key={member.id}
              threadId={threadId}
              agent={agent}
              member={member}
              view={views.get(member.subThreadId)}
              now={now}
            />
          ))}
        </Animated.View>
      ) : null}
    </View>
  )
})
