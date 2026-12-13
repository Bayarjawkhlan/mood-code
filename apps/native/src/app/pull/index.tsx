import { type ReactNode, useCallback, useEffect, useState } from 'react'

import { Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { Trans, useLingui } from '@lingui/react/macro'
import type { MergeMethod, PullRequestActivity } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'

import { GlassCircleFace } from '@/components/glass'
import { GroupCard, SectionHeader } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage } from '@/connection/session'
import { Markdown } from '@/features/chat/markdown'
import { MERGE_LABELS, confirmApprove, confirmMerge, loadPullRequest } from '@/features/pull-requests/actions'
import {
  CHECK_LABELS,
  LabelChip,
  REVIEW_LABELS,
  StateBadge,
  checkLook,
  reviewLook
} from '@/features/pull-requests/badges'
import { shortRepo } from '@/features/pull-requests/utils'
import { timeAgo } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { useConnection } from '@/stores/connection'
import { usePullRequestDetail } from '@/stores/pull-requests'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const MERGE = 'merge:'

function Row({ children, onPress, last }: { children: ReactNode; onPress?: () => void; last?: boolean }) {
  const theme = useTheme()
  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: theme.separator
      }}
    >
      {children}
    </View>
  )
  if (!onPress) return content
  return (
    <Pressable accessibilityRole='button' onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      {content}
    </Pressable>
  )
}

function ActivityItem({ entry, now }: { entry: PullRequestActivity; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const when = timeAgo(t, entry.at, now)
  const who = 'author' in entry ? (entry.author ?? t`Someone`) : null
  switch (entry.type) {
    case 'comment':
    case 'review': {
      const look = entry.type === 'review' ? reviewLook(theme, entry.state) : null
      const verdict = entry.type === 'review' ? t(REVIEW_LABELS[entry.state]) : null
      return (
        <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {look ? <Icon name={look.icon} size={14} color={look.color} /> : null}
            <Txt variant='small' weight='semibold' numberOfLines={1} style={{ flexShrink: 1 }}>
              {who}
            </Txt>
            {verdict ? (
              <Txt variant='small' tone='secondary'>
                {verdict}
              </Txt>
            ) : null}
            <Txt variant='small' tone='tertiary' style={{ marginLeft: 'auto' }}>
              {when}
            </Txt>
          </View>
          {entry.body.trim() ? <Markdown text={entry.body} /> : null}
        </View>
      )
    }
    case 'commit':
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 9 }}>
          <Icon name='branch' size={13} color={theme.textTertiary} />
          <Txt variant='small' style={{ flex: 1 }} numberOfLines={2}>
            {entry.headline}
          </Txt>
          <Txt variant='caption' tone='tertiary' style={{ fontFamily: FONTS.mono }}>
            {entry.oid.slice(0, 7)}
          </Txt>
        </View>
      )
    case 'opened':
    case 'merged':
    case 'closed': {
      const text =
        entry.type === 'opened'
          ? t`${who} opened this ${when}`
          : entry.type === 'merged'
            ? t`${who} merged this ${when}`
            : t`Closed ${when}`
      return (
        <Txt variant='small' tone='secondary' style={{ paddingHorizontal: 16, paddingVertical: 9 }}>
          {text}
        </Txt>
      )
    }
  }
}

export default function PullRequestScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const headerInset = useHeaderInset()
  const now = useNow(30_000)
  const params = useLocalSearchParams<{ repo: string; number: string }>()
  const repo = params.repo ?? ''
  const number = Number(params.number)
  const pr = usePullRequestDetail(repo, number)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [failure, setFailure] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(
    () =>
      loadPullRequest(repo, number)
        .then(() => setFailure(null))
        .catch((error: unknown) => setFailure(errorMessage(error))),
    [repo, number]
  )

  useEffect(() => {
    if (connected) void load()
  }, [connected, load])

  const refresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const title = `${shortRepo(repo)} #${number}`

  if (!pr)
    return (
      <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: headerInset }}>
        {failure ? (
          <StateView
            title={t`Couldn't load this pull request`}
            message={failure}
            action={{ label: t`Try again`, onPress: () => void load() }}
          />
        ) : (
          <StateView loading message={connected ? t`Loading pull request…` : t`Waiting for the desktop…`} />
        )}
        <ScreenHeader title={title} />
      </View>
    )

  const disabled = !connected || (pr.state !== 'open' && pr.state !== 'draft')
  const canMerge = pr.state === 'open' && pr.merge.canMerge && pr.merge.methods.length > 0
  const menu: MenuAction[] = [
    ...(canMerge
      ? [
          {
            id: 'merge',
            title: t`Merge`,
            image: 'arrow.triangle.merge' as const,
            subactions: pr.merge.methods.map((method): MenuAction => ({
              id: MERGE + method,
              title: t(MERGE_LABELS[method]),
              attributes: { disabled }
            }))
          }
        ]
      : []),
    { id: 'approve', title: t`Approve`, image: 'checkmark.circle', attributes: { disabled } },
    { id: 'requestChanges', title: t`Request changes`, image: 'xmark.circle', attributes: { disabled } },
    { id: 'comment', title: t`Comment`, image: 'text.bubble', attributes: { disabled: !connected } },
    { id: 'github', title: t`Open on GitHub`, image: 'safari' }
  ]

  const runAction = (id: string) => {
    if (id.startsWith(MERGE)) {
      confirmMerge(repo, number, id.slice(MERGE.length) as MergeMethod, pr.merge.deleteBranch)
      return
    }
    switch (id) {
      case 'approve':
        confirmApprove(repo, number)
        return
      case 'requestChanges':
      case 'comment':
        router.push({ pathname: '/pull/reply', params: { repo, number: String(number), kind: id } })
        return
      case 'github':
        void Linking.openURL(pr.url)
        return
    }
  }

  const { headRef, baseRef, additions, deletions } = pr
  const author = pr.author ?? t`Someone`
  const updated = timeAgo(t, pr.updatedAt, now)

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: headerInset + 16, paddingBottom: 48, gap: 8 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={theme.textSecondary}
            progressViewOffset={headerInset}
          />
        }
      >
        <View style={{ paddingHorizontal: 20, gap: 10 }}>
          <Txt variant='stateTitle' weight='semibold' selectable>
            {pr.title}
          </Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <StateBadge state={pr.state} />
            <Txt variant='small' tone='secondary' style={{ flexShrink: 1 }}>
              {t`${author} · updated ${updated}`}
            </Txt>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Icon name='branch' size={13} color={theme.textSecondary} />
            <Txt variant='small' tone='secondary' style={{ fontFamily: FONTS.mono }} numberOfLines={1}>
              {headRef}
            </Txt>
            <Icon name='arrowRight' size={12} color={theme.textTertiary} />
            <Txt variant='small' tone='secondary' style={{ fontFamily: FONTS.mono }} numberOfLines={1}>
              {baseRef}
            </Txt>
            <Txt variant='small' color={theme.success} style={{ marginLeft: 6 }}>
              +{additions}
            </Txt>
            <Txt variant='small' color={theme.danger}>
              −{deletions}
            </Txt>
          </View>
          {pr.labels.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {pr.labels.map((label) => (
                <LabelChip key={label.name} label={label} />
              ))}
            </View>
          ) : null}
          {!connected ? (
            <Txt variant='meta' tone='warning'>
              <Trans>Offline: showing what was loaded last. Actions come back when the desktop does.</Trans>
            </Txt>
          ) : failure ? (
            <Txt variant='meta' tone='warning' selectable>
              {failure}
            </Txt>
          ) : null}
        </View>

        <SectionHeader title={t`Description`} />
        <GroupCard>
          <View style={{ padding: 16 }}>
            {pr.body.trim() ? (
              <Markdown text={pr.body} />
            ) : (
              <Txt tone='secondary'>
                <Trans>No description.</Trans>
              </Txt>
            )}
          </View>
        </GroupCard>

        {pr.checks.length > 0 ? (
          <>
            <SectionHeader title={t`Checks`} />
            <GroupCard>
              {pr.checks.map((check, index) => {
                const look = checkLook(theme, check.state)
                const url = check.url
                return (
                  <Row
                    key={`${check.workflow ?? ''}/${check.name}/${index}`}
                    last={index === pr.checks.length - 1}
                    onPress={url ? () => void Linking.openURL(url) : undefined}
                  >
                    <Icon name={look.icon} size={17} color={look.color} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Txt variant='meta' numberOfLines={1}>
                        {check.name}
                      </Txt>
                      {check.workflow ? (
                        <Txt variant='caption' tone='secondary' numberOfLines={1}>
                          {check.workflow}
                        </Txt>
                      ) : null}
                    </View>
                    <Txt variant='caption' tone='secondary'>
                      {t(CHECK_LABELS[check.state])}
                    </Txt>
                  </Row>
                )
              })}
            </GroupCard>
          </>
        ) : null}

        {pr.reviewers.length > 0 ? (
          <>
            <SectionHeader title={t`Reviewers`} />
            <GroupCard>
              {pr.reviewers.map((reviewer, index) => {
                const look = reviewLook(theme, reviewer.state)
                return (
                  <Row key={reviewer.login} last={index === pr.reviewers.length - 1}>
                    <Icon name={look.icon} size={17} color={look.color} />
                    <Txt variant='meta' numberOfLines={1} style={{ flex: 1 }}>
                      {reviewer.login}
                    </Txt>
                    <Txt variant='caption' tone='secondary'>
                      {t(REVIEW_LABELS[reviewer.state])}
                    </Txt>
                  </Row>
                )
              })}
            </GroupCard>
          </>
        ) : null}

        <SectionHeader title={t`Files changed`} />
        <GroupCard>
          {pr.files === null ? (
            <View style={{ padding: 16 }}>
              <Txt tone='secondary'>
                <Trans>GitHub did not list the files.</Trans>
              </Txt>
            </View>
          ) : pr.files.length === 0 ? (
            <View style={{ padding: 16 }}>
              <Txt tone='secondary'>
                <Trans>No files changed.</Trans>
              </Txt>
            </View>
          ) : (
            pr.files.map((file, index) => (
              <Row
                key={file.path}
                last={index === (pr.files?.length ?? 0) - 1}
                onPress={() =>
                  router.push({ pathname: '/pull/file', params: { repo, number: String(number), path: file.path } })
                }
              >
                <Icon name='doc' size={16} color={theme.textSecondary} />
                <Txt variant='small' numberOfLines={1} ellipsizeMode='head' style={{ flex: 1, fontFamily: FONTS.mono }}>
                  {file.path}
                </Txt>
                <Txt variant='caption' color={theme.success}>
                  +{file.additions}
                </Txt>
                <Txt variant='caption' color={theme.danger}>
                  −{file.deletions}
                </Txt>
                <Icon name='chevronRight' size={12} color={theme.chevron} />
              </Row>
            ))
          )}
        </GroupCard>

        {pr.activity.length > 0 ? (
          <>
            <SectionHeader title={t`Activity`} />
            <GroupCard>
              {pr.activity.map((entry, index) => (
                <ActivityItem key={`${entry.type}:${entry.at}:${index}`} entry={entry} now={now} />
              ))}
            </GroupCard>
          </>
        ) : null}
      </ScrollView>
      <ScreenHeader
        title={title}
        subtitle={repo}
        right={
          <MenuView
            title={title}
            actions={menu}
            colorScheme={theme.scheme}
            onPressAction={({ nativeEvent }) => runAction(nativeEvent.event)}
          >
            <View accessible accessibilityRole='button' accessibilityLabel={t`Pull request actions`}>
              <GlassCircleFace icon='ellipsis' />
            </View>
          </MenuView>
        }
      />
    </View>
  )
}
