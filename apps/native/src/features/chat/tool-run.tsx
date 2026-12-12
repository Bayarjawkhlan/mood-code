import { type ReactNode, memo, useState } from 'react'

import { Pressable, ScrollView, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import { exitCodeOf, prettyJson, runIcons } from '@mood-code/protocol/tools'
import type { ToolCallInfo } from '@mood-code/protocol/tools'

import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { duration } from '@/lib/time'
import { FONTS } from '@/theme/fonts'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

import {
  ACTION_ICONS,
  type RunItem,
  type ThinkingItem,
  type ToolItem,
  callInfo,
  liveText,
  rowVerb,
  runCalls,
  runSentence
} from './tool-runs'

function ToolIcon({ call, color }: { call: ToolCallInfo; color: string }) {
  return <Icon name={ACTION_ICONS[call.action]} size={13} color={color} />
}

type RowProps = { open: boolean; onToggle: () => void; hint?: string; dim?: boolean; children: ReactNode }

function Row({ open, onToggle, hint, dim, children }: RowProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole='button'
      accessibilityState={{ expanded: open }}
      accessibilityHint={hint}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 4,
        opacity: pressed ? 0.6 : dim ? 0.75 : 1
      })}
    >
      {children}
      <Icon name={open ? 'chevronUp' : 'chevronDown'} size={10} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}

function OutputBox({ text, isError, note }: { text: string; isError: boolean; note?: ReactNode }) {
  const theme = useTheme()
  return (
    <View
      style={{
        marginTop: 4,
        marginBottom: 6,
        marginLeft: 21,
        backgroundColor: theme.surfaceCode,
        borderWidth: 1,
        borderColor: isError ? theme.dangerSurface : theme.separator,
        borderRadius: RADIUS,
        maxHeight: 320,
        overflow: 'hidden'
      }}
    >
      <ScrollView nestedScrollEnabled>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 12 }}>
          <Txt variant='codeSmall' mono selectable color={isError ? theme.danger : theme.syntax.text}>
            {text}
          </Txt>
        </ScrollView>
      </ScrollView>
      {note ? (
        <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
          {note}
        </Txt>
      ) : null}
    </View>
  )
}

function CallOutput({ item, call }: { item: ToolItem; call: ToolCallInfo }) {
  const { t } = useLingui()
  if (item.output === null) return <OutputBox text={t`Still running…`} isError={false} />
  const output = item.output || t`(no output)`
  const code = item.isError ? exitCodeOf(item.output) : null
  const status = code !== null ? t`Exit code ${code}` : item.isError ? t`Failed` : t`Succeeded`
  const truncated = item.outputTruncated ? t`Output truncated on the desktop.` : null
  switch (call.kind) {
    case 'command':
      return <OutputBox text={output} isError={item.isError} note={truncated ? `${status} · ${truncated}` : status} />
    case 'web':
    case 'task':
    case 'mcp':
    case 'other':
      return <OutputBox text={prettyJson(output)} isError={item.isError} note={truncated} />
    case 'read':
    case 'search':
    case 'edit':
      return <OutputBox text={output} isError={item.isError} note={truncated} />
  }
}

export const ToolCallRow = memo(function ToolCallRow({ item }: { item: ToolItem }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const call = callInfo(item)
  const verb = rowVerb(t, call)
  const color = item.isError ? theme.danger : theme.textSecondary
  return (
    <View>
      <Row open={open} onToggle={() => setOpen(!open)} hint={t`Shows the tool output`}>
        <ToolIcon call={call} color={color} />
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {verb ? (
            <Txt variant='small' color={color} numberOfLines={1} style={{ flexShrink: 0, maxWidth: '70%' }}>
              {verb}
            </Txt>
          ) : null}
          {call.target ? (
            <Txt
              variant='small'
              tone='secondary'
              numberOfLines={1}
              ellipsizeMode='middle'
              style={{ flex: 1, fontFamily: FONTS.mono, fontSize: 12.5 }}
            >
              {call.target}
            </Txt>
          ) : null}
        </View>
        {item.added !== undefined && item.removed !== undefined ? (
          <Txt variant='caption' mono>
            <Txt variant='caption' mono color={theme.success}>
              +{item.added}
            </Txt>{' '}
            <Txt variant='caption' mono color={theme.danger}>
              −{item.removed}
            </Txt>
          </Txt>
        ) : null}
        {item.output === null ? <StatusRing state='working' decorative size={11} /> : null}
        {item.isError ? (
          <Txt variant='caption' tone='danger'>
            <Trans>failed</Trans>
          </Txt>
        ) : null}
      </Row>
      {open ? <CallOutput item={item} call={call} /> : null}
    </View>
  )
})

const firstLine = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? ''

export const ThoughtRow = memo(function ThoughtRow({ item }: { item: ThinkingItem }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  return (
    <View>
      <Row open={open} onToggle={() => setOpen(!open)} hint={t`Shows the whole thought`} dim>
        <Icon name='thought' size={13} color={theme.textTertiary} />
        <Txt variant='small' tone='tertiary'>
          <Trans>Thought</Trans>
        </Txt>
        <Txt variant='small' tone='tertiary' numberOfLines={1} style={{ flex: 1 }}>
          {open ? '' : firstLine(item.text)}
        </Txt>
      </Row>
      {open ? (
        <View style={{ marginLeft: 21, marginBottom: 6, gap: 4 }}>
          <Txt variant='small' tone='secondary' selectable>
            {item.text}
          </Txt>
          {item.textTruncated ? (
            <Txt variant='caption' tone='tertiary'>
              <Trans>The rest of this thought is on the desktop.</Trans>
            </Txt>
          ) : null}
        </View>
      ) : null}
    </View>
  )
})

function RunRow({ item }: { item: RunItem }) {
  return item.kind === 'tool' ? <ToolCallRow item={item} /> : <ThoughtRow item={item} />
}

// A lone call shows as its own row; two or more fold under one summary line with a live tail while running.
export const ToolRun = memo(function ToolRun({ items }: { items: RunItem[] }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const calls = runCalls(items)
  if (calls.length <= 1) {
    return (
      <View>
        {items.map((item) => (
          <RunRow key={item.id} item={item} />
        ))}
      </View>
    )
  }
  const tools = items.filter((item): item is ToolItem => item.kind === 'tool')
  const current = tools.findLast((item) => item.output === null)
  const failed = tools.filter((item) => item.isError).length
  const sentence = runSentence(t, calls)
  const live = current ? liveText(t, callInfo(current)) : null
  return (
    <View>
      <Row open={open} onToggle={() => setOpen(!open)} hint={t`Shows each tool call`}>
        <View style={{ flexDirection: 'row', gap: 3 }}>
          {runIcons(calls)
            .slice(0, 3)
            .map((call) => (
              <ToolIcon key={call.server?.id ?? call.kind} call={call} color={theme.textSecondary} />
            ))}
        </View>
        <Txt variant='small' tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
          {live ? `${sentence} · ${live}…` : sentence}
        </Txt>
        {current ? <StatusRing state='working' decorative size={11} /> : null}
        {failed > 0 ? (
          <Txt variant='caption' tone='danger'>
            {t`${failed} failed`}
          </Txt>
        ) : null}
      </Row>
      {open ? (
        <View style={{ paddingLeft: 4 }}>
          {items.map((item) => (
            <RunRow key={item.id} item={item} />
          ))}
        </View>
      ) : null}
    </View>
  )
})

type WorkFoldProps = { durationMs: number | null; children: ReactNode }

export function WorkFold({ durationMs, children }: WorkFoldProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const length = durationMs === null ? null : duration(t, durationMs)
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole='button'
        accessibilityState={{ expanded: open }}
        accessibilityHint={t`Shows the messages and tool calls before the reply`}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 4,
          borderBottomWidth: open ? 1 : 0,
          borderBottomColor: theme.separator,
          paddingBottom: open ? 10 : 4,
          opacity: pressed ? 0.6 : 1
        })}
      >
        <Txt variant='small' tone='secondary'>
          {length === null ? t`Show the work` : t`Worked for ${length}`}
        </Txt>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={10} color={theme.chevron} weight='semibold' />
      </Pressable>
      {open ? children : null}
    </View>
  )
}
