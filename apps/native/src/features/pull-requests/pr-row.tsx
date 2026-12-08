import { memo } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { PullRequestRepo, PullRequestSummary } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { ChecksIcon, LabelChip, ReviewIcon, stateColor } from '@/features/pull-requests/badges'
import { shortRepo } from '@/features/pull-requests/utils'
import { relativeTime } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

type Props = { pr: PullRequestSummary; repo: PullRequestRepo | undefined; now: number }

export const PullRequestRow = memo(function PullRequestRow({ pr, repo, now }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const { number } = pr
  const where = repo
    ? repo.environmentName
      ? `${repo.projectName} · ${repo.environmentName}`
      : repo.projectName
    : shortRepo(pr.repo)
  const author = pr.author
  const byline = author ? t`#${number} by ${author}` : `#${number}`
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/pull', params: { repo: pr.repo, number: String(pr.number) } })}
      accessibilityRole='button'
      accessibilityHint={t`Opens the pull request`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
    >
      <View style={{ paddingLeft: 17, paddingTop: 15, paddingBottom: 14, paddingRight: 18, gap: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name={pr.state === 'merged' ? 'merge' : 'pullRequest'} size={14} color={stateColor(theme, pr.state)} />
          <Txt variant='meta' tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
            {where}
          </Txt>
          <Txt variant='small' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
            {relativeTime(t, pr.updatedAt, now)}
          </Txt>
        </View>
        <Txt variant='rowTitle' weight='medium' numberOfLines={2}>
          {pr.title}
        </Txt>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Txt variant='small' tone='secondary' numberOfLines={1} style={{ flexShrink: 1 }}>
            {byline}
          </Txt>
          <View style={{ flex: 1, flexDirection: 'row', gap: 4, overflow: 'hidden' }}>
            {pr.labels.slice(0, 3).map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </View>
          {pr.checks ? <ChecksIcon checks={pr.checks} /> : null}
          {pr.review ? <ReviewIcon review={pr.review} /> : null}
        </View>
      </View>
    </Pressable>
  )
})
