import { Fragment, useState } from 'react'

import { View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { BotItemView } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Txt } from '@/components/text'
import { COLUMN_LABELS } from '@/features/bots/labels'
import { Age, MoreRow, Row, SectionTitle } from '@/features/bots/parts'
import { boardColumns } from '@/features/bots/utils'
import { relativeTime } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

function ItemRow({ botId, item, now }: { botId: string; item: BotItemView; now: number }) {
  const { t } = useLingui()
  const { askedBy, commentCount } = item
  const detail = [
    askedBy === null ? null : t`Asked for by ${askedBy}`,
    commentCount > 0 ? t`${plural(commentCount, { one: '# comment', other: '# comments' })}` : null,
    item.stale ? t`Not touched for days` : null
  ]
  return (
    <Row
      title={item.title}
      quiet={item.column === 'done'}
      detail={detail.filter(Boolean).join(' · ')}
      trailing={<Age>{relativeTime(t, item.updatedAt, now)}</Age>}
      hint={t`Opens the item`}
      onPress={() => router.push({ pathname: '/bot/[botId]/item', params: { botId, itemId: item.id } })}
    />
  )
}

type Props = { botId: string; board: BotItemView[]; doneOmitted: number; now: number }

export function Board({ botId, board, doneOmitted, now }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [doneOpen, setDoneOpen] = useState(false)
  if (board.length + doneOmitted === 0) return null
  const columns = boardColumns(board)
  const done = columns.find(({ column }) => column === 'done')?.items ?? []
  const doneCount = done.length + doneOmitted
  return (
    <View>
      <SectionTitle title={t`Board`} />
      {columns
        .filter(({ column }) => column !== 'done')
        .map(({ column, items }) => (
          <Fragment key={column}>
            <Txt
              variant='caption'
              weight='medium'
              color={column === 'needsYou' ? theme.warn : theme.textSecondary}
              accessibilityRole='header'
              style={{ paddingHorizontal: 17, paddingTop: 12, paddingBottom: 2 }}
            >
              {`${t(COLUMN_LABELS[column])} · ${items.length}`}
            </Txt>
            {items.map((item) => (
              <ItemRow key={item.id} botId={botId} item={item} now={now} />
            ))}
          </Fragment>
        ))}
      {doneCount > 0 ? (
        <MoreRow label={t`Done (${doneCount})`} open={doneOpen} onPress={() => setDoneOpen(!doneOpen)} />
      ) : null}
      {doneOpen ? done.map((item) => <ItemRow key={item.id} botId={botId} item={item} now={now} />) : null}
      {doneOpen && doneOmitted > 0 ? (
        <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 17, paddingTop: 10 }}>
          {t`${plural(doneOmitted, { one: '# older item is on the computer.', other: '# older items are on the computer.' })}`}
        </Txt>
      ) : null}
    </View>
  )
}
