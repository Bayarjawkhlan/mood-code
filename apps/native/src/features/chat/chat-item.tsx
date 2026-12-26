import { memo, useState } from 'react'

import { Pressable, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, useLingui } from '@lingui/react/macro'
import type { ChatItemView, SubThreadStatus } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'

import { Icon, type IconName } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { ProposalCard } from '@/features/automations/proposal-card'
import { RequestPrompt } from '@/features/bots/request-prompt'
import { Markdown } from '@/features/chat/markdown'
import { ThoughtRow, ToolCallRow } from '@/features/chat/tool-run'
import type { UserItem } from '@/features/chat/utils'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = {
  item: ChatItemView
  threadId: string
  footer: boolean
  onHoldPrompt?: (item: UserItem) => void
}

function UserBubble({ item, onHold }: { item: UserItem; onHold?: (item: UserItem) => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { text, imageCount } = item
  return (
    <View style={{ alignItems: 'flex-end', paddingLeft: 48 }}>
      <Pressable
        onLongPress={onHold ? () => onHold(item) : undefined}
        disabled={!onHold}
        accessibilityHint={onHold ? t`Hold for actions` : undefined}
        style={({ pressed }) => ({
          backgroundColor: pressed ? theme.selected : theme.userBubble,
          borderRadius: RADIUS,
          paddingHorizontal: 15,
          paddingVertical: 10,
          gap: 6
        })}
      >
        {imageCount > 0 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name='photo' size={14} color={theme.textSecondary} />
            <Txt variant='small' tone='secondary'>
              <Plural value={imageCount} one='# image' other='# images' />
            </Txt>
          </View>
        ) : null}
        <Txt variant='chat' selectable={!onHold}>
          {text}
        </Txt>
      </Pressable>
    </View>
  )
}

function AssistantFooter({ text }: { text: string }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [copied, setCopied] = useState(false)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, paddingTop: 12, paddingLeft: 4 }}>
      <Pressable
        hitSlop={10}
        accessibilityRole='button'
        accessibilityLabel={copied ? t`Copied` : t`Copy reply`}
        onPress={async () => {
          await Clipboard.setStringAsync(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        <Icon name={copied ? 'check' : 'copy'} size={15} color={theme.textSecondary} />
      </Pressable>
    </View>
  )
}

export const SUB_STATUS: Record<SubThreadStatus, MessageDescriptor> = {
  running: msg`Working`,
  done: msg`Done`,
  failed: msg`Failed`,
  stopped: msg`Stopped`
}

export function openSubThread(threadId: string, item: Extract<ChatItemView, { kind: 'subThread' }>) {
  router.push({
    pathname: '/thread/[threadId]/sub/[subThreadId]',
    params: { threadId, subThreadId: item.subThreadId, title: item.title }
  })
}

function SubThreadRow({ item, threadId }: { item: Extract<ChatItemView, { kind: 'subThread' }>; threadId: string }) {
  const theme = useTheme()
  const { t } = useLingui()
  const icon: IconName = item.subKind === 'subagent' ? 'subagent' : 'branch'
  const statusColor =
    item.status === 'running' ? theme.working : item.status === 'failed' ? theme.danger : theme.textSecondary
  return (
    <Pressable
      onPress={() => openSubThread(threadId, item)}
      accessibilityRole='button'
      accessibilityHint={t`Opens the sub-thread`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: RADIUS,
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup
      })}
    >
      <Icon name={icon} size={17} color={theme.text} />
      <View style={{ flex: 1, gap: 1 }}>
        <Txt weight='medium' numberOfLines={1}>
          {item.title}
        </Txt>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {item.status === 'running' ? <StatusRing state='working' decorative size={12} /> : null}
          <Txt variant='caption' color={statusColor}>
            {item.subKind === 'subagent' ? t`Subagent` : t`Side thread`} · {t(SUB_STATUS[item.status])}
          </Txt>
        </View>
      </View>
      <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}

export const ChatItem = memo(function ChatItem({ item, threadId, footer, onHoldPrompt }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  switch (item.kind) {
    case 'user':
      return item.request ? (
        <RequestPrompt item={item} request={item.request} onHold={onHoldPrompt} />
      ) : (
        <UserBubble item={item} onHold={onHoldPrompt} />
      )
    case 'assistant':
      return (
        <View>
          <Markdown text={item.text} />
          {footer ? <AssistantFooter text={item.text} /> : null}
        </View>
      )
    case 'tool':
      return <ToolCallRow item={item} />
    case 'thinking':
      return <ThoughtRow item={item} />
    case 'subThread':
      return <SubThreadRow item={item} threadId={threadId} />
    case 'notice':
      if (item.proposal) return <ProposalCard threadId={threadId} proposal={item.proposal} text={item.text} />
      return (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingVertical: 2 }}>
          <Icon
            name={item.tone === 'error' ? 'warning' : 'info'}
            size={14}
            color={item.tone === 'error' ? theme.danger : theme.textSecondary}
            style={{ marginTop: 3 }}
          />
          <Txt variant='meta' tone={item.tone === 'error' ? 'danger' : 'secondary'} selectable style={{ flex: 1 }}>
            {item.text}
          </Txt>
        </View>
      )
    case 'memory': {
      const summary = item.summary
      return (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingVertical: 2 }}>
          <Icon name='memory' size={14} color={theme.textSecondary} style={{ marginTop: 3 }} />
          <Txt
            variant='meta'
            tone='secondary'
            style={{ flex: 1, textDecorationLine: item.undone ? 'line-through' : 'none' }}
          >
            {item.undone ? t`Memory undone: ${summary}` : t`Saved to memory: ${summary}`}
          </Txt>
        </View>
      )
    }
    default:
      return null
  }
})
