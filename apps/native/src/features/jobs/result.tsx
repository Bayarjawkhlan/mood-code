import { useState } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobCheckView, JobDetail, JobFinding, JobPoint, JobResultState, JobReviewView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { MoreRow, Row, SectionTitle } from '@/features/bots/parts'
import { Markdown } from '@/features/chat/markdown'
import { addFollowUps, openJobPart } from '@/features/jobs/actions'
import { CheckInputs } from '@/features/jobs/check-inputs'
import { Chevron, resultMark } from '@/features/jobs/look-parts'
import { openJob, openThread } from '@/lib/open-thread'
import { duration, timeAgo } from '@/lib/time'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { useAddedFollowUps } from '@/stores/jobs'
import { useTheme } from '@/theme/use-theme'

const PADDING = 17

function Mark({ state }: { state: JobResultState }) {
  const theme = useTheme()
  const { icon, color } = resultMark(theme, state)
  return <Icon name={icon} size={16} color={color} weight='semibold' />
}

function HandIn({ detail, now }: { detail: JobDetail; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { handIn } = detail
  if (!handIn) return null
  const { at, summary, noChange, outdated } = handIn
  const ago = timeAgo(t, at, now)
  return (
    <>
      <SectionTitle title={t`What its agent says`} />
      <View style={{ paddingHorizontal: PADDING, gap: 9 }}>
        {outdated ? (
          <Txt variant='small' color={theme.warn}>
            {t`This is from before the last change.`}
          </Txt>
        ) : null}
        {summary ? <Markdown text={summary} /> : null}
        {noChange ? <Txt variant='meta'>{t`It changed nothing: ${noChange}`}</Txt> : null}
        <Txt variant='caption' tone='secondary'>
          {t`Handed in ${ago}`}
        </Txt>
      </View>
    </>
  )
}

function Check({ jobId, check, now }: { jobId: string; check: JobCheckView; now: number }) {
  const { t } = useLingui()
  const { state, command, at, code, timedOut, durationMs, output, inputs } = check
  const titles: Record<JobResultState, string> = {
    passed: t`The check passed`,
    failed: timedOut ? t`The check ran too long` : t`The check failed`,
    missing: t`The check has not run`,
    old: t`The check is from before the last change`
  }
  const took = duration(t, durationMs)
  const ago = at === null ? null : timeAgo(t, at, now)
  const facts = [
    command,
    code === null || code === 0 ? null : t`exit code ${code}`,
    at === null ? null : took,
    ago
  ].filter((fact) => fact !== null)
  return (
    <>
      <Row
        leading={<Mark state={state} />}
        title={titles[state]}
        detail={facts.join(' · ')}
        label={[titles[state], ...facts].join(', ')}
        trailing={output ? <Chevron /> : null}
        hint={output ? t`Opens its output` : undefined}
        onPress={output ? () => openJobPart(jobId, 'output') : undefined}
      />
      {inputs.length > 0 ? (
        <View style={{ paddingHorizontal: PADDING, paddingVertical: 10 }}>
          <CheckInputs inputs={inputs} />
        </View>
      ) : null}
    </>
  )
}

function Finding({ finding }: { finding: JobFinding }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { serious, file, line, text } = finding
  const place = line === null ? file : `${file}:${line}`
  return (
    <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: PADDING, paddingVertical: 8 }}>
      <View style={{ width: 18, alignItems: 'center', paddingTop: 2 }}>
        <Icon name={serious ? 'warning' : 'info'} size={14} color={serious ? theme.warn : theme.textSecondary} />
      </View>
      <View accessible style={{ flex: 1, gap: 2 }}>
        {file ? (
          <Txt variant='caption' mono tone='secondary' numberOfLines={2} ellipsizeMode='middle'>
            {place}
          </Txt>
        ) : null}
        <Txt variant='meta' accessibilityLabel={serious ? t`Serious: ${text}` : text}>
          {text}
        </Txt>
      </View>
    </View>
  )
}

function Review({ review }: { review: JobReviewView }) {
  const { t } = useLingui()
  const { state, running, by, summary, findings, threadId } = review
  const titles: Record<JobResultState, string> = {
    passed: t`The review found nothing serious`,
    failed: t`The review wants changes`,
    missing: t`Not reviewed`,
    old: t`The review is from before the last change`
  }
  const title = running ? t`A review runs` : titles[state]
  return (
    <>
      <Row
        leading={running ? <StatusRing state='working' size={16} decorative /> : <Mark state={state} />}
        title={title}
        detail={by === '' ? null : by}
        label={by === '' ? title : `${title}, ${by}`}
        trailing={threadId === null ? null : <Chevron />}
        hint={threadId === null ? undefined : t`Opens the review’s thread`}
        onPress={threadId === null ? undefined : () => openThread(threadId)}
      />
      {summary ? (
        <View style={{ paddingHorizontal: PADDING, paddingVertical: 10 }}>
          <Markdown text={summary} />
        </View>
      ) : null}
      {findings.map((finding, index) => (
        <Finding key={index} finding={finding} />
      ))}
    </>
  )
}

function Point({ point }: { point: JobPoint }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { text, agent, reviewer } = point
  const answer = reviewer ?? agent
  const said = reviewer ? t`Its reviewer` : t`Its agent`
  const state = answer === null ? t`no answer yet` : answer.met ? t`met` : t`not met`
  return (
    <View
      accessible
      accessibilityLabel={`${text}, ${state}${answer?.proof ? `. ${said}: ${answer.proof}` : ''}`}
      style={{ flexDirection: 'row', gap: 12, paddingHorizontal: PADDING, paddingVertical: 8 }}
    >
      <View style={{ width: 18, alignItems: 'center', paddingTop: 2 }}>
        {answer === null ? (
          <StatusRing state='read' size={14} decorative />
        ) : (
          <Icon
            name={answer.met ? 'check' : 'close'}
            size={14}
            color={answer.met ? theme.success : theme.warn}
            weight='semibold'
          />
        )}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant='meta'>{text}</Txt>
        {agent?.proof ? (
          <Txt variant='small' tone='secondary'>
            {t`Its agent: ${agent.proof}`}
          </Txt>
        ) : null}
        {reviewer?.proof ? (
          <Txt variant='small' tone='secondary'>
            {t`Its reviewer: ${reviewer.proof}`}
          </Txt>
        ) : null}
      </View>
    </View>
  )
}

function FollowUps({ detail }: { detail: JobDetail }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { card, handIn } = detail
  const connected = useConnection((state) => state.status.kind === 'connected')
  const added = useAddedFollowUps(card.id, handIn?.at ?? 0)
  const [picks, setPicks] = useState<readonly number[]>([])
  const [busy, run] = useBusy()
  if (!handIn || handIn.followUps.length === 0) return null
  const chosen = picks.filter((pick) => !added.includes(pick))
  const toggle = (index: number) => {
    void Haptics.selectionAsync()
    setPicks((current) => (current.includes(index) ? current.filter((pick) => pick !== index) : [...current, index]))
  }
  const add = async () => {
    if (await addFollowUps(card.id, handIn.at, chosen)) setPicks([])
  }
  return (
    <>
      <SectionTitle title={t`Follow-ups its agent suggests`} count={handIn.followUps.length} />
      {handIn.followUps.map((text, index) => {
        const isAdded = added.includes(index)
        const isChosen = isAdded || picks.includes(index)
        return (
          <Pressable
            key={index}
            onPress={() => toggle(index)}
            disabled={isAdded}
            accessibilityRole='checkbox'
            accessibilityLabel={isAdded ? t`${text}, added` : text}
            accessibilityState={{ checked: isChosen, disabled: isAdded }}
            style={({ pressed }) => ({
              minHeight: 48,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: PADDING - 2,
              paddingVertical: 8,
              opacity: pressed ? 0.6 : 1
            })}
          >
            <Icon
              name={isChosen ? 'checkCircleFill' : 'circle'}
              size={22}
              color={isAdded ? theme.textSecondary : isChosen ? theme.tint : theme.textTertiary}
            />
            <View style={{ flex: 1 }}>
              <Txt variant='meta' tone={isAdded ? 'secondary' : 'primary'}>
                {text}
              </Txt>
              {isAdded ? (
                <Txt variant='caption' tone='secondary'>
                  {t`Added to Pending`}
                </Txt>
              ) : null}
            </View>
          </Pressable>
        )
      })}
      {chosen.length > 0 ? (
        <View style={{ paddingHorizontal: PADDING }}>
          <Button label={t`Add as jobs`} kind='primary' grow disabled={!connected || busy} onPress={() => run(add)} />
        </View>
      ) : null}
    </>
  )
}

function PastPlan({ detail }: { detail: JobDetail }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const { plan, card } = detail
  if (!plan || card.actions.includes('answerPlan')) return null
  return (
    <>
      <SectionTitle title={t`Plan`} />
      {open ? (
        <View style={{ paddingHorizontal: PADDING }}>
          <Markdown text={plan.text} />
        </View>
      ) : null}
      <MoreRow
        label={open ? t`Hide its plan` : plan.approved ? t`Read the plan you agreed to` : t`Read its last plan`}
        open={open}
        onPress={() => setOpen((current) => !current)}
      />
    </>
  )
}

function Overlaps({ detail }: { detail: JobDetail }) {
  const { t } = useLingui()
  const { overlaps } = detail
  if (overlaps.length === 0) return null
  return (
    <>
      <SectionTitle title={t`Files other jobs change too`} count={overlaps.length} />
      {overlaps.map(({ file, jobs }) => (
        <Row
          key={file}
          title={file}
          detail={jobs.map((job) => job.title).join(', ')}
          onPress={jobs[0] ? () => openJob(jobs[0]?.jobId ?? '') : undefined}
        />
      ))}
    </>
  )
}

export function Result({ detail, now }: { detail: JobDetail; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { card, report, check, review, points } = detail
  const chars = report ? Math.max(1, Math.round(report.chars / 1000)) : 0
  const ago = report ? timeAgo(t, report.at, now) : ''
  const facts = t`About ${chars}k characters · ${ago}`
  const hasProof = check !== null || review !== null
  return (
    <>
      <HandIn detail={detail} now={now} />
      {report ? (
        <>
          <SectionTitle title={t`Report`} />
          <Row
            leading={<Icon name='report' size={17} color={theme.text} />}
            title={t`Read its report`}
            detail={facts}
            label={`${t`Read its report`}, ${facts}`}
            trailing={<Chevron />}
            onPress={() => openJobPart(card.id, 'report')}
          />
        </>
      ) : null}
      {hasProof ? <SectionTitle title={t`Proof`} /> : null}
      {check ? <Check jobId={card.id} check={check} now={now} /> : null}
      {review ? <Review review={review} /> : null}
      {points.length > 0 ? (
        <>
          <SectionTitle title={t`Done when`} count={points.length} />
          {points.map((point) => (
            <Point key={point.id} point={point} />
          ))}
        </>
      ) : null}
      <FollowUps detail={detail} />
      <PastPlan detail={detail} />
      <Overlaps detail={detail} />
    </>
  )
}
