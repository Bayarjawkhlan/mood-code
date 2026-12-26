import { useState } from 'react'

import { ScrollView, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { SheetHeader } from '@/components/sheet-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { handOverItem, setItemDone } from '@/features/bots/actions'
import { COLUMN_LABELS } from '@/features/bots/labels'
import { Fact, LinkLine } from '@/features/bots/parts'
import { useWatchedHome } from '@/features/bots/use-home'
import { openThread } from '@/lib/open-thread'
import { timeAgo } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { useBot } from '@/stores/bots'
import { useConnection } from '@/stores/connection'
import { HAIRLINE } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export default function BotItemSheet() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const { botId, itemId } = useLocalSearchParams<{ botId: string; itemId: string }>()
  const now = useNow(30_000)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const bot = useBot(botId)
  const home = useWatchedHome(botId)
  const [busy, setBusy] = useState(false)
  const item = home?.board.find((candidate) => candidate.id === itemId)

  const header = (
    <SheetHeader
      title={item ? t(COLUMN_LABELS[item.column]) : t`Item`}
      left={<GlassCircle icon='close' label={t`Close`} onPress={() => router.back()} />}
    />
  )
  if (!item)
    return (
      <View style={{ flex: 1 }}>
        {header}
        {home ? (
          <StateView title={t`This item is gone`} message={t`It is no longer on the board.`} />
        ) : (
          <StateView loading message={t`Loading the bot…`} />
        )}
      </View>
    )

  const { askedBy, threadId } = item
  const name = bot?.name ?? t`Bot`
  const isDone = item.column === 'done'
  const older = item.commentCount - item.comments.length
  const updated = timeAgo(t, item.updatedAt, now)

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    await action()
    setBusy(false)
  }

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {header}
      <View style={{ paddingHorizontal: 20, gap: 16 }}>
        <View style={{ gap: 6 }}>
          <Txt variant='stateTitle' weight='semibold' selectable>
            {item.title}
          </Txt>
          <Txt variant='caption' tone='secondary'>
            {item.stale ? t`Changed ${updated} · Not touched for days` : t`Changed ${updated}`}
          </Txt>
        </View>
        {item.note ? (
          <Txt variant='chat' selectable>
            {item.note}
          </Txt>
        ) : null}
        {item.noteTruncated ? (
          <Txt variant='caption' tone='secondary'>
            {t`The note is cut short here. The computer has all of it.`}
          </Txt>
        ) : null}
        <LinkLine url={item.link} />
        {askedBy === null ? null : <Fact label={t`Asked for by`}>{askedBy}</Fact>}
        {threadId ? <Button label={t`Open its thread`} grow fill onPress={() => openThread(threadId)} /> : null}
        {item.comments.length > 0 ? (
          <View style={{ gap: 10 }}>
            <Txt variant='label' weight='medium' tone='secondary' accessibilityRole='header'>
              {t`Comments`}
            </Txt>
            {older > 0 ? (
              <Txt variant='caption' tone='secondary'>
                {t`${plural(older, { one: '# older comment is on the computer.', other: '# older comments are on the computer.' })}`}
              </Txt>
            ) : null}
            {item.comments.map((comment, index) => (
              <View
                key={index}
                style={{ gap: 3, paddingTop: 10, borderTopWidth: HAIRLINE, borderTopColor: theme.line }}
              >
                <Txt variant='caption' tone='secondary'>
                  {`${comment.byOwner ? t`You` : name} · ${timeAgo(t, comment.at, now)}`}
                </Txt>
                <Txt variant='meta' selectable>
                  {comment.text}
                </Txt>
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ gap: 10, paddingTop: 4 }}>
          {item.canHandOver ? (
            <Button
              label={t`Hand to ${name}`}
              kind='primary'
              fill
              disabled={busy || !connected}
              onPress={() => void run(() => handOverItem(botId, itemId))}
            />
          ) : null}
          <Button
            label={isDone ? t`Reopen` : t`Mark done`}
            fill
            disabled={busy || !connected}
            onPress={() => void run(() => setItemDone(botId, itemId, !isDone))}
          />
          {item.canHandOver && askedBy !== null ? (
            <Txt variant='caption' tone='secondary'>
              {t`${askedBy} asked for this, so ${name} works on it in a chat of its own, with the access ${askedBy} has and not yours.`}
            </Txt>
          ) : null}
        </View>
      </View>
    </ScrollView>
  )
}
