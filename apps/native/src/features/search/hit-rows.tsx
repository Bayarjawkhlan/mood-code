import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { ThreadHit } from '@mood-code/protocol'

import { BotFace } from '@/components/bot-face'
import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { Txt } from '@/components/text'
import { chatTitle } from '@/features/bots/labels'
import { markWords } from '@/features/search/mark-words'
import { MarkedText } from '@/features/search/marked-text'
import { timeAgo } from '@/lib/time'
import { useBot } from '@/stores/bots'
import { useProject } from '@/stores/threads'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Match = ThreadHit['matches'][number]

export type HitRow =
  | { type: 'thread'; id: string; hit: ThreadHit }
  | { type: 'match'; id: string; hit: ThreadHit; match: Match }
  | { type: 'more'; id: string; hit: ThreadHit }

export function hitRows(hits: readonly ThreadHit[]): HitRow[] {
  return hits.flatMap((hit): HitRow[] => [
    { type: 'thread', id: hit.thread.id, hit },
    ...hit.matches.map((match): HitRow => ({
      type: 'match',
      id: `${hit.thread.id} ${match.subThreadId ?? ''} ${match.itemId}`,
      hit,
      match
    })),
    ...(hit.more ? [{ type: 'more', id: `${hit.thread.id} more`, hit } as const] : [])
  ])
}

type ThreadProps = { hit: ThreadHit; query: string; now: number; onOpen: () => void }

export function HitThreadRow({ hit, query, now, onOpen }: ThreadProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const { thread, archived } = hit
  const project = useProject(thread.projectId)
  const bot = useBot(thread.bot?.botId)
  const title = chatTitle(t, thread)
  const about = [project?.name, bot?.name, thread.environmentName, timeAgo(t, thread.lastActivityAt, now)]
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole='button'
      accessibilityHint={t`Opens the thread`}
      style={({ pressed }) => ({
        minHeight: 52,
        paddingHorizontal: 17,
        paddingTop: 18,
        paddingBottom: 6,
        flexDirection: 'row',
        gap: 12,
        backgroundColor: pressed ? theme.surfaceGroup : 'transparent'
      })}
    >
      <View style={{ paddingTop: 2 }}>
        {bot && !project ? <BotFace face={bot.face} size={18} /> : <ProjectIcon project={project} size={18} />}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <MarkedText
          weight='semibold'
          numberOfLines={2}
          parts={hit.titleMatch ? markWords(title, query) : [{ text: title }]}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 }}>
          {archived ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: RADIUS,
                borderWidth: HAIRLINE,
                borderColor: theme.line2
              }}
            >
              <Icon name='archive' size={11} color={theme.textSecondary} />
              <Txt variant='caption' tone='secondary'>{t`Archived`}</Txt>
            </View>
          ) : null}
          <Txt variant='caption' tone='secondary' numberOfLines={1} style={{ flexShrink: 1 }}>
            {about.filter(Boolean).join(' · ')}
          </Txt>
        </View>
      </View>
    </Pressable>
  )
}

export function HitMatchRow({ match, onOpen }: { match: Match; onOpen: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { by, before, text, after, subThreadId } = match
  const who = by === 'user' ? t`You` : t`Agent`
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole='button'
      accessibilityHint={t`Opens the thread at this message`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : 'transparent' })}
    >
      <View style={{ minHeight: 44, marginLeft: 47, paddingRight: 17, paddingVertical: 9, gap: 2 }}>
        <Txt variant='caption' tone='secondary'>
          {subThreadId === undefined ? who : t`${who}, in a sub-thread`}
        </Txt>
        <MarkedText
          variant='meta'
          tone='secondary'
          numberOfLines={3}
          parts={[{ text: before }, { text, isMatch: true }, { text: after }]}
        />
      </View>
      <View style={{ height: 0.5, marginLeft: 47, backgroundColor: theme.separator }} />
    </Pressable>
  )
}
