import { type ReactNode, memo } from 'react'

import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { BotRing, BotView, ProjectView, ThreadSummary } from '@mood-code/protocol'

import { BotAvatar } from '@/components/bot-face'
import { Icon, type IconName } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { RING_LABELS, StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { BOT_STATUS } from '@/features/bots/labels'
import { setHidden } from '@/features/projects/actions'
import { ProjectMenu } from '@/features/projects/project-menu'
import { showRowActions } from '@/features/threads/thread-actions'
import { type ThreadRing, threadRing } from '@/features/threads/utils'
import { relativeTime } from '@/lib/time'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const LEADING = 18

type FrameProps = {
  leading: ReactNode
  title: string
  trailing?: ReactNode
  selected?: boolean
  expanded?: boolean
  quiet?: boolean
  indent?: number
  label: string
  onPress: () => void
  onLongPress?: () => void
}

function RowFrame(props: FrameProps) {
  const { leading, title, trailing, selected, expanded, quiet, indent = 0, label, onPress, onLongPress } = props
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ selected, expanded }}
      style={({ pressed }) => ({
        minHeight: 44,
        marginHorizontal: 8,
        paddingLeft: 10 + indent,
        paddingRight: 10,
        paddingVertical: 6,
        gap: 12,
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: RADIUS,
        backgroundColor: selected ? theme.selected : pressed ? theme.raise : 'transparent'
      })}
    >
      <View style={{ width: LEADING, alignItems: 'center' }}>{leading}</View>
      <Txt
        variant='meta'
        weight={selected ? 'medium' : 'regular'}
        tone={quiet && !selected ? 'secondary' : 'primary'}
        numberOfLines={1}
        style={{ flex: 1 }}
      >
        {title}
      </Txt>
      {trailing}
    </Pressable>
  )
}

function Meta({ children }: { children: string | number }) {
  return (
    <Txt variant='caption' tone='secondary' mono style={{ fontVariant: ['tabular-nums'] }}>
      {children}
    </Txt>
  )
}

type PageRowProps = { icon: IconName; title: string; badge?: string | null; selected: boolean; onPress: () => void }

export function PageRow({ icon, title, badge, selected, onPress }: PageRowProps) {
  const theme = useTheme()
  return (
    <RowFrame
      leading={<Icon name={icon} size={18} color={theme.text} />}
      title={title}
      trailing={badge ? <Meta>{badge}</Meta> : undefined}
      label={badge ? `${title}, ${badge}` : title}
      selected={selected}
      onPress={onPress}
    />
  )
}

type ProjectRowProps = {
  project: ProjectView
  title: string
  count: number
  ring: ThreadRing
  open: boolean
  onToggle: (projectId: string) => void
  onLeave: (go: () => void) => void
}

export const DrawerProjectRow = memo(function DrawerProjectRow(props: ProjectRowProps) {
  const { project, title, count, ring, open, onToggle, onLeave } = props
  const theme = useTheme()
  const { t } = useLingui()
  const waiting = !open && ring !== 'idle'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ flex: 1 }}>
        <RowFrame
          leading={<ProjectIcon project={project} size={LEADING} />}
          title={title}
          trailing={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {waiting ? <StatusRing state={ring} size={12} decorative /> : null}
              {open || count === 0 ? null : <Meta>{count}</Meta>}
              {count === 0 ? null : (
                <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} color={theme.chevron} weight='semibold' />
              )}
            </View>
          }
          label={waiting ? `${title}, ${t(RING_LABELS[ring])}` : title}
          expanded={count === 0 ? undefined : open}
          onPress={() => onToggle(project.id)}
        />
      </View>
      <ProjectMenu project={project} onLeave={onLeave}>
        <View
          accessible
          accessibilityRole='button'
          accessibilityLabel={t`Actions for ${title}`}
          style={{
            width: 40,
            height: 44,
            marginLeft: -8,
            marginRight: 8,
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          <Icon name='ellipsis' size={15} color={theme.textSecondary} />
        </View>
      </ProjectMenu>
    </View>
  )
})

type HiddenRowProps = { project: ProjectView; title: string; onOpen: (projectId: string) => void }

export function HiddenProjectRow({ project, title, onOpen }: HiddenRowProps) {
  const { t } = useLingui()
  const { id, name } = project
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ flex: 1 }}>
        <RowFrame
          leading={<ProjectIcon project={project} size={LEADING} />}
          title={title}
          quiet
          indent={14}
          label={title}
          onPress={() => onOpen(id)}
        />
      </View>
      <Pressable
        onPress={() => void setHidden(project, false)}
        accessibilityRole='button'
        accessibilityLabel={t`Show ${name} in the list`}
        style={({ pressed }) => ({
          height: 44,
          paddingHorizontal: 12,
          marginRight: 8,
          justifyContent: 'center',
          opacity: pressed ? 0.5 : 1
        })}
      >
        <Txt variant='caption' tone='tint' maxFontSizeMultiplier={1.4}>
          {t`Show`}
        </Txt>
      </Pressable>
    </View>
  )
}

export function MessagesRow({ query, onPress }: { query: string; onPress: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <View style={{ marginTop: 14, paddingTop: 8, borderTopWidth: 0.5, borderTopColor: theme.separator }}>
      <RowFrame
        leading={<Icon name='search' size={16} color={theme.tint} />}
        title={t`Search “${query}” in all messages`}
        trailing={<Icon name='chevronRight' size={12} color={theme.chevron} weight='semibold' />}
        label={t`Search “${query}” in all messages`}
        onPress={onPress}
      />
    </View>
  )
}

type ThreadRowProps = {
  thread: ThreadSummary
  now: number
  nested?: boolean
  settled: boolean
  selected: boolean
  // Set on a pinned row, which stands apart from its project.
  project?: ProjectView
  onOpen: (threadId: string) => void
}

export const DrawerThreadRow = memo(function DrawerThreadRow(props: ThreadRowProps) {
  const { thread, now, nested, settled, selected, project, onOpen } = props
  const { t } = useLingui()
  const ring = threadRing(thread)
  const age = relativeTime(t, settled ? (thread.settledAt ?? thread.lastActivityAt) : thread.lastActivityAt, now)
  return (
    <RowFrame
      leading={<StatusRing state={settled ? 'read' : ring} size={ring === 'doneUnread' ? 10 : 14} decorative />}
      title={thread.title}
      label={
        ring === 'idle' || settled ? `${thread.title}, ${age}` : `${thread.title}, ${t(RING_LABELS[ring])}, ${age}`
      }
      trailing={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {project ? <ProjectIcon project={project} size={14} /> : null}
          <Meta>{age}</Meta>
        </View>
      }
      quiet={settled ? true : ring === 'idle'}
      indent={nested ? 14 : 0}
      selected={selected}
      onPress={() => onOpen(thread.id)}
      onLongPress={() => showRowActions(thread, onOpen)}
    />
  )
})

type FoldHeadingProps = { kind: 'settled' | 'hidden'; count: number; open: boolean; onToggle: () => void }

export function FoldHeadingRow({ kind, count, open, onToggle }: FoldHeadingProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const isSettled = kind === 'settled'
  return (
    <View style={{ marginTop: 14 }}>
      <RowFrame
        leading={<Icon name={isSettled ? 'check' : 'eyeOff'} size={14} color={theme.textSecondary} weight='semibold' />}
        title={isSettled ? t`Settled` : t`Hidden projects`}
        label={isSettled ? t`Settled (${count})` : t`Hidden projects (${count})`}
        quiet
        trailing={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Meta>{count}</Meta>
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} color={theme.chevron} weight='semibold' />
          </View>
        }
        expanded={open}
        onPress={onToggle}
      />
    </View>
  )
}

type BotsHeadingProps = {
  count: number
  needsYou: number
  ring: BotRing
  open: boolean
  onToggle: () => void
}

export function BotsHeadingRow({ count, needsYou, ring, open, onToggle }: BotsHeadingProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const status = open || ring === 'idle' ? null : t(BOT_STATUS[ring])
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole='button'
      accessibilityLabel={status ? t`Bots (${count}), ${status}` : t`Bots (${count})`}
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => ({
        minHeight: 44,
        marginTop: 6,
        paddingLeft: 18,
        paddingRight: 18,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Txt variant='label' weight='medium' tone='secondary' style={{ flex: 1 }}>
        {t`Bots`}
      </Txt>
      {status ? <StatusRing state={ring} size={12} decorative /> : null}
      {open ? null : <Meta>{needsYou > 0 ? needsYou : count}</Meta>}
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}

function Mark({ icon, count, color }: { icon: IconName; count?: number; color: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      <Icon name={icon} size={12} color={color} />
      {count === undefined ? null : (
        <Txt variant='caption' mono color={color} style={{ fontVariant: ['tabular-nums'] }}>
          {count}
        </Txt>
      )}
    </View>
  )
}

type BotRowProps = { bot: BotView; now: number; selected: boolean; onOpen: (botId: string) => void }

export const DrawerBotRow = memo(function DrawerBotRow({ bot, now, selected, onOpen }: BotRowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const { name, needsYou, newSuggestions, activity } = bot
  const age = bot.activityAt === null ? null : relativeTime(t, bot.activityAt, now)
  const label = [
    name,
    t(BOT_STATUS[bot.ring]),
    bot.unread ? t`Unread` : null,
    needsYou > 0 ? t`${needsYou} waiting for you` : null,
    newSuggestions > 0 ? t`${plural(newSuggestions, { one: '# new suggestion', other: '# new suggestions' })}` : null,
    bot.muted ? t`Muted` : null,
    activity,
    age
  ]
  const surface = selected ? theme.selected : theme.rail
  return (
    <Pressable
      onPress={() => onOpen(bot.id)}
      accessibilityRole='button'
      accessibilityLabel={label.filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      style={({ pressed }) => ({
        minHeight: 54,
        marginHorizontal: 8,
        paddingLeft: 5,
        paddingRight: 10,
        paddingVertical: 7,
        gap: 9,
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: RADIUS,
        backgroundColor: selected ? theme.selected : pressed ? theme.raise : 'transparent'
      })}
    >
      <View style={{ opacity: bot.paused ? 0.5 : 1 }}>
        <BotAvatar face={bot.face} ring={bot.ring} size={28} surface={surface} />
      </View>
      <View style={{ flex: 1, gap: 1, opacity: bot.paused ? 0.6 : 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Txt
            variant='meta'
            weight={bot.unread ? 'semibold' : selected ? 'medium' : 'regular'}
            numberOfLines={1}
            style={{ flexShrink: 1 }}
          >
            {name}
          </Txt>
          {bot.muted ? <Icon name='bellOff' size={11} color={theme.textSecondary} /> : null}
          <View style={{ flex: 1 }} />
          {age ? <Meta>{age}</Meta> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Txt
            variant='caption'
            weight={bot.unread ? 'medium' : 'regular'}
            tone={bot.unread ? 'primary' : 'secondary'}
            numberOfLines={1}
            style={{ flex: 1 }}
          >
            {activity}
          </Txt>
          {newSuggestions > 0 ? <Mark icon='suggestion' count={newSuggestions} color={theme.textSecondary} /> : null}
          {needsYou > 0 ? <Mark icon='approval' count={needsYou} color={theme.warn} /> : null}
        </View>
      </View>
    </Pressable>
  )
})
