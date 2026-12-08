import { memo, useState } from 'react'

import { Pressable, ScrollView, View } from 'react-native'

import type { ChatItemView, SubThreadStatus } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'

import { Icon, type IconName } from '@/components/icon'
import { Spinner } from '@/components/spinner'
import { Txt } from '@/components/text'
import { Markdown } from '@/features/chat/markdown'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

type Props = { item: ChatItemView; threadId: string; footer: boolean }

function UserBubble({ text, imageCount }: { text: string; imageCount: number }) {
  const theme = useTheme()
  return (
    <View style={{ alignItems: 'flex-end', paddingLeft: 48 }}>
      <View
        style={{
          backgroundColor: theme.userBubble,
          borderRadius: 20,
          borderCurve: 'continuous',
          paddingHorizontal: 15,
          paddingVertical: 10,
          gap: 6
        }}
      >
        {imageCount > 0 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name='photo' size={14} color={theme.textSecondary} />
            <Txt variant='small' tone='secondary'>
              {imageCount === 1 ? '1 image' : `${imageCount} images`}
            </Txt>
          </View>
        ) : null}
        <Txt variant='chat' selectable>
          {text}
        </Txt>
      </View>
    </View>
  )
}

function AssistantFooter({ text }: { text: string }) {
  const theme = useTheme()
  const [copied, setCopied] = useState(false)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, paddingTop: 12, paddingLeft: 4 }}>
      <Pressable
        hitSlop={10}
        accessibilityRole='button'
        accessibilityLabel={copied ? 'Copied' : 'Copy reply'}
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

function ToolRow({ item }: { item: Extract<ChatItemView, { kind: 'tool' }> }) {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  const color = item.isError ? theme.danger : theme.textSecondary
  return (
    <View>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole='button'
        accessibilityState={{ expanded: open }}
        accessibilityHint={item.output === null ? undefined : 'Shows the tool output'}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 9,
          paddingVertical: 4,
          opacity: pressed ? 0.6 : 1
        })}
      >
        <Icon name={item.isError ? 'warning' : 'tool'} size={14} color={color} />
        <Txt variant='meta' weight='semibold' color={color}>
          {item.name}
        </Txt>
        <Txt
          variant='meta'
          tone='secondary'
          numberOfLines={1}
          ellipsizeMode='middle'
          style={{ flex: 1, fontFamily: FONTS.mono, fontSize: 13 }}
        >
          {item.detail}
        </Txt>
        {item.output === null ? null : (
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={11} color={theme.chevron} weight='semibold' />
        )}
      </Pressable>
      {open && item.output !== null ? (
        <View
          style={{
            marginTop: 6,
            backgroundColor: theme.surfaceCode,
            borderWidth: 1,
            borderColor: item.isError ? theme.dangerSurface : theme.separator,
            borderRadius: 10,
            borderCurve: 'continuous',
            maxHeight: 320,
            overflow: 'hidden'
          }}
        >
          <ScrollView nestedScrollEnabled>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 12 }}>
              <Txt variant='codeSmall' mono selectable color={item.isError ? theme.danger : theme.syntax.text}>
                {item.output || '(no output)'}
              </Txt>
            </ScrollView>
          </ScrollView>
          {item.outputTruncated ? (
            <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
              Output truncated on the desktop.
            </Txt>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const SUB_STATUS: Record<SubThreadStatus, string> = {
  running: 'Working',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

function SubThreadRow({ item, threadId }: { item: Extract<ChatItemView, { kind: 'subThread' }>; threadId: string }) {
  const theme = useTheme()
  const icon: IconName = item.subKind === 'subagent' ? 'subagent' : 'branch'
  const statusColor =
    item.status === 'running' ? theme.working : item.status === 'failed' ? theme.danger : theme.textSecondary
  return (
    <Pressable
      onPress={() =>
        router.push({ pathname: '/thread/[threadId]', params: { threadId, sub: item.subThreadId, title: item.title } })
      }
      accessibilityRole='button'
      accessibilityHint='Opens the sub-thread'
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 16,
        borderCurve: 'continuous',
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup
      })}
    >
      <Icon name={icon} size={17} color={theme.text} />
      <View style={{ flex: 1, gap: 1 }}>
        <Txt weight='medium' numberOfLines={1}>
          {item.title}
        </Txt>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {item.status === 'running' ? <Spinner color={theme.working} size={12} /> : null}
          <Txt variant='caption' color={statusColor}>
            {item.subKind === 'subagent' ? 'Subagent' : 'Side thread'} · {SUB_STATUS[item.status]}
          </Txt>
        </View>
      </View>
      <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}

export const ChatItem = memo(function ChatItem({ item, threadId, footer }: Props) {
  const theme = useTheme()
  switch (item.kind) {
    case 'user':
      return <UserBubble text={item.text} imageCount={item.imageCount} />
    case 'assistant':
      return (
        <View>
          <Markdown text={item.text} />
          {footer ? <AssistantFooter text={item.text} /> : null}
        </View>
      )
    case 'tool':
      return <ToolRow item={item} />
    case 'subThread':
      return <SubThreadRow item={item} threadId={threadId} />
    case 'notice':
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
    case 'memory':
      return (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingVertical: 2 }}>
          <Icon name='memory' size={14} color={theme.textSecondary} style={{ marginTop: 3 }} />
          <Txt
            variant='meta'
            tone='secondary'
            style={{ flex: 1, textDecorationLine: item.undone ? 'line-through' : 'none' }}
          >
            {item.undone ? 'Memory undone: ' : 'Saved to memory: '}
            {item.summary}
          </Txt>
        </View>
      )
    default:
      return null
  }
})
