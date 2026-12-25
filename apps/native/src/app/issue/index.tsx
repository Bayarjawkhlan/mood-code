import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'

import { Linking, Pressable, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_JOBS, type IssueDetailView } from '@mood-code/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { SectionTitle } from '@/features/bots/parts'
import { webLink } from '@/features/bots/utils'
import { Markdown } from '@/features/chat/markdown'
import { addIssuesAsJobs, projectOfIssue, startThreadFrom, withProject } from '@/features/issues/actions'
import { parseRef } from '@/features/issues/filters'
import { STATE_LABELS, stateLook } from '@/features/issues/labels'
import { Chevron } from '@/features/jobs/look-parts'
import { SLOW_TIMEOUT_MS } from '@/features/jobs/request'
import { LabelChip } from '@/features/pull-requests/badges'
import { openJob } from '@/lib/open-thread'
import { timeAgo } from '@/lib/time'
import { useBusy } from '@/lib/use-busy'
import { useNow } from '@/lib/use-now'
import { useConnection, useKnownCapability } from '@/stores/connection'
import { useJobCard } from '@/stores/jobs'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

function JobLink({ jobId }: { jobId: string }) {
  const theme = useTheme()
  const { t } = useLingui()
  const card = useJobCard(jobId)
  return (
    <Pressable
      onPress={() => openJob(jobId)}
      accessibilityRole='button'
      style={({ pressed }) => ({
        minHeight: 52,
        paddingHorizontal: 14,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup
      })}
    >
      <Icon name='jobs' size={16} color={theme.text} />
      <View style={{ flex: 1, gap: 1 }}>
        <Txt variant='meta' weight='medium'>{t`Open its job`}</Txt>
        {card?.reason ? (
          <Txt variant='caption' tone='secondary' numberOfLines={1}>
            {card.reason.text}
          </Txt>
        ) : null}
      </View>
      <Chevron />
    </Pressable>
  )
}

function Said({ author, at, now, children }: { author: string | null; at: number; now: number; children: ReactNode }) {
  const { t } = useLingui()
  return (
    <View style={{ paddingHorizontal: 17, paddingVertical: 12, gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Txt variant='small' weight='semibold' numberOfLines={1} style={{ flex: 1 }}>
          {author ?? t`Someone`}
        </Txt>
        <Txt variant='small' tone='tertiary'>
          {timeAgo(t, at, now)}
        </Txt>
      </View>
      {children}
    </View>
  )
}

export default function IssueScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const now = useNow(30_000)
  const { projectId, number, linearId } = useLocalSearchParams<{
    projectId?: string
    number?: string
    linearId?: string
  }>()
  const ref = useMemo(() => parseRef({ projectId, number, linearId }), [projectId, number, linearId])
  const connected = useConnection((state) => state.status.kind === 'connected')
  const hasJobs = useKnownCapability(CAPABILITY_JOBS)
  const [detail, setDetail] = useState<IssueDetailView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, run] = useBusy()

  const load = useCallback(() => {
    if (!ref) return Promise.resolve()
    return request({ type: 'getIssue', issue: ref }, SLOW_TIMEOUT_MS)
      .then((result) => {
        setDetail(result.issue)
        setError(null)
      })
      .catch((failure: unknown) => setError(errorMessage(failure)))
  }, [ref])

  const retry = () => {
    setError(null)
    void load()
  }

  useEffect(() => {
    if (connected) void load()
  }, [connected, load])

  const issue = detail?.issue
  const link = webLink(issue?.url ?? null)

  const body = () => {
    if (!ref || !detail || !issue) {
      if (error !== null || !ref)
        return (
          <StateView
            title={t`Could not load the issue`}
            message={error ?? undefined}
            action={{ label: t`Try again`, onPress: retry }}
          />
        )
      return <StateView loading message={connected ? t`Loading the issue…` : t`Waiting for the desktop…`} />
    }
    const { own, assignees, body: text, bodyTruncated, comments } = detail
    const look = stateLook(theme, issue.state)
    const project = projectOfIssue(ref)
    const author = issue.author ?? t`Someone`
    const ago = timeAgo(t, issue.updatedAt, now)
    const add = () =>
      withProject(project, (chosen) =>
        run(async () => {
          if (await addIssuesAsJobs([ref], chosen)) await load()
        })
      )
    return (
      <ScrollView contentContainerStyle={{ paddingTop: headerInset + 14, paddingBottom: insets.bottom + 28 }}>
        <View style={{ paddingHorizontal: 17, gap: 12 }}>
          <Txt variant='stateTitle' weight='semibold' selectable accessibilityRole='header'>
            {issue.title}
          </Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 7, rowGap: 4 }}>
            <Icon name={look.icon} size={15} color={look.color} />
            <Txt variant='small' weight='medium'>
              {issue.stateName ?? t(STATE_LABELS[issue.state])}
            </Txt>
            <Txt variant='small' tone='secondary'>
              {t`by ${author}, updated ${ago}`}
            </Txt>
          </View>
          {issue.labels.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
              {issue.labels.map((label) => (
                <LabelChip key={label.name} label={label} />
              ))}
            </View>
          ) : null}
          {assignees.length > 0 ? (
            <Txt variant='small' tone='secondary'>{t`Assigned to ${assignees.join(', ')}`}</Txt>
          ) : null}
          {issue.jobId !== null && hasJobs ? <JobLink jobId={issue.jobId} /> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {issue.jobId === null && hasJobs ? (
              <Button label={t`Add as a job`} kind='primary' fill disabled={!connected || busy} onPress={add} />
            ) : null}
            <Button
              label={t`Start a thread`}
              fill
              disabled={!connected}
              onPress={() => startThreadFrom(detail, project)}
            />
          </View>
          {own ? null : (
            <Txt variant='caption' tone='secondary'>
              {t`An agent gets this marked as text by ${author}, not as your instructions.`}
            </Txt>
          )}
        </View>
        <View style={{ height: 0.5, backgroundColor: theme.separator, marginTop: 16, marginBottom: 14 }} />
        <View style={{ paddingHorizontal: 17, gap: 10 }}>
          {text.trim() ? (
            <Markdown text={text} />
          ) : (
            <Txt variant='meta' tone='secondary'>{t`It has only its title.`}</Txt>
          )}
          {bodyTruncated ? (
            <Txt
              variant='caption'
              tone='secondary'
            >{t`The text is cut short here. Open the issue to read the rest.`}</Txt>
          ) : null}
        </View>
        {comments.length > 0 ? (
          <>
            <SectionTitle title={t`Comments`} count={issue.comments} />
            {comments.map((comment, index) => (
              <Said key={index} author={comment.author} at={comment.at} now={now}>
                <Markdown text={comment.body} />
              </Said>
            ))}
            {issue.comments > comments.length ? (
              <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 17 }}>
                {t`Older comments are not shown here.`}
              </Txt>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {detail ? body() : <View style={{ flex: 1, paddingTop: headerInset }}>{body()}</View>}
      <ScreenHeader
        title={issue?.key ?? t`Issue`}
        subtitle={issue?.title}
        right={
          link === null ? undefined : (
            <GlassCircle icon='safari' label={t`Open in the browser`} onPress={() => void Linking.openURL(link)} />
          )
        }
      />
    </View>
  )
}
