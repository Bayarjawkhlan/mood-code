import { useState } from 'react'

import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { JobLine, JobsAway } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { MoreRow } from '@/features/bots/parts'
import { dismissAway, openMergeAll } from '@/features/jobs/actions'
import { whenText } from '@/features/jobs/times'
import { openJob } from '@/lib/open-thread'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const NAMED = 3

function Lines({ title, lines, warn = false }: { title: string; lines: readonly JobLine[]; warn?: boolean }) {
  const theme = useTheme()
  const { t } = useLingui()
  if (lines.length === 0) return null
  const more = lines.length - NAMED
  return (
    <View>
      <Txt variant='caption' weight='medium' color={warn ? theme.warn : theme.textSecondary} accessibilityRole='header'>
        {title}
      </Txt>
      {lines.slice(0, NAMED).map(({ jobId, title: job, text }) => (
        <Pressable
          key={jobId}
          onPress={() => openJob(jobId)}
          accessibilityRole='button'
          style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
        >
          <Txt variant='small' weight='medium' numberOfLines={1}>
            {job}
          </Txt>
          {text ? (
            <Txt variant='caption' tone='secondary' numberOfLines={1}>
              {text}
            </Txt>
          ) : null}
        </Pressable>
      ))}
      {more > 0 ? (
        <Txt variant='caption' tone='secondary'>
          {t`and ${more} more`}
        </Txt>
      ) : null}
    </View>
  )
}

export function AwayCard({ away, now }: { away: JobsAway; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const { next, added } = away
  const hasJobs = away.needsYou.length + away.ready.length + away.merged.length > 0
  const since = whenText(t, away.from, now)
  const nextTitle = next?.type === 'job' ? next.title : next?.branch
  const openNext = () => {
    if (next?.type === 'job') openJob(next.jobId)
    else if (next) openMergeAll(next.projectId, next.branch)
  }
  return (
    <View
      style={{
        marginHorizontal: 16,
        paddingLeft: 14,
        paddingBottom: 12,
        gap: 10,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line2,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, paddingTop: 8 }}>
          <Txt variant='meta' weight='semibold' accessibilityRole='header'>
            {t`While you were away`}
          </Txt>
          <Txt variant='caption' tone='secondary'>
            {t`${since} until now`}
          </Txt>
        </View>
        <Pressable
          onPress={() => void dismissAway()}
          accessibilityRole='button'
          accessibilityLabel={t`Close the summary`}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.5 : 1
          })}
        >
          <Icon name='close' size={14} color={theme.textSecondary} weight='semibold' />
        </Pressable>
      </View>
      <View style={{ gap: 2, paddingRight: 14 }}>
        {[away.readyText, away.needsYouText, away.spentText]
          .filter((line) => line !== '')
          .map((line) => (
            <Txt key={line} variant='small'>
              {line}
            </Txt>
          ))}
        {added > 0 ? (
          <Txt variant='small'>
            {t`${plural(added, { one: 'Agents added # job.', other: 'Agents added # jobs.' })}`}
          </Txt>
        ) : null}
      </View>
      {open ? (
        <View style={{ gap: 8, paddingRight: 14 }}>
          <Lines title={t`Needs you`} lines={away.needsYou} warn />
          <Lines title={t`Ready to look at`} lines={away.ready} />
          <Lines title={t`Merged`} lines={away.merged} />
        </View>
      ) : null}
      {hasJobs ? (
        <View style={{ marginLeft: -17, marginVertical: -8 }}>
          <MoreRow
            label={open ? t`Hide the jobs` : t`Show the jobs`}
            open={open}
            onPress={() => setOpen((current) => !current)}
          />
        </View>
      ) : null}
      {nextTitle ? (
        <Pressable
          onPress={openNext}
          accessibilityRole='button'
          style={({ pressed }) => ({
            minHeight: 44,
            marginRight: 14,
            paddingHorizontal: 12,
            paddingVertical: 8,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            borderRadius: RADIUS,
            borderWidth: HAIRLINE,
            borderColor: theme.line2,
            opacity: pressed ? 0.6 : 1
          })}
        >
          <Txt variant='small' weight='medium' numberOfLines={2} style={{ flex: 1 }}>
            {next?.type === 'job' ? t`Next: “${nextTitle}”` : t`Next: merge ${nextTitle}`}
          </Txt>
          <Icon name='arrowRight' size={14} color={theme.text} />
        </Pressable>
      ) : null}
    </View>
  )
}
