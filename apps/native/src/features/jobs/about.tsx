import type { ReactNode } from 'react'

import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { JobDetail, JobOrigin, ProjectView } from '@mood-code/protocol'
import { withHiddenNamed } from '@mood-code/protocol/hidden'

import { ProjectIcon } from '@/components/project-icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { LinkLine, Row, SectionTitle } from '@/features/bots/parts'
import { Markdown } from '@/features/chat/markdown'
import { openJobPart } from '@/features/jobs/actions'
import { Box, Chevron } from '@/features/jobs/look-parts'
import { costText, whenText } from '@/features/jobs/times'
import { openJob, openThread } from '@/lib/open-thread'
import { roundDuration } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 5 }}>
      <Txt variant='meta' tone='secondary' style={{ width: '36%' }}>
        {label}
      </Txt>
      <View style={{ flex: 1 }}>
        {typeof children === 'string' ? (
          <Txt variant='meta' selectable>
            {children}
          </Txt>
        ) : (
          children
        )}
      </View>
    </View>
  )
}

function Origin({ origin }: { origin: JobOrigin }) {
  const { t } = useLingui()
  if (origin.type === 'issue') {
    const { key, url } = origin
    return (
      <View style={{ gap: 2 }}>
        <Txt variant='meta'>{t`Issue ${key}`}</Txt>
        <LinkLine url={url} />
      </View>
    )
  }
  const { title } = origin
  return (
    <Pressable
      onPress={() => (origin.type === 'job' ? openJob(origin.jobId) : openThread(origin.threadId))}
      accessibilityRole='link'
      hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Txt variant='meta' tone='tint' numberOfLines={3}>
        {title}
      </Txt>
    </Pressable>
  )
}

function EditLink({ jobId }: { jobId: string }) {
  const { t } = useLingui()
  return (
    <Pressable
      onPress={() => openJobPart(jobId, 'edit')}
      accessibilityRole='button'
      hitSlop={{ top: 4, bottom: 4, left: 12, right: 12 }}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
    >
      <Txt variant='meta' tone='tint'>{t`Edit`}</Txt>
    </Pressable>
  )
}

export function JobText({ detail }: { detail: JobDetail }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { card, description, descriptionTruncated, quote, imageCount, fileNames, textBy } = detail
  const attached = [
    imageCount > 0 ? t`${plural(imageCount, { one: '# image', other: '# images' })}` : null,
    ...fileNames
  ].filter((name) => name !== null)
  return (
    <>
      <SectionTitle title={t`The job`} trailing={<EditLink jobId={card.id} />} />
      <View style={{ paddingHorizontal: 17, gap: 12 }}>
        {quote ? (
          <Box title={quote.label}>
            <Txt variant='meta' selectable showsHidden numberOfLines={12}>
              {quote.text}
            </Txt>
            <LinkLine url={quote.url} />
          </Box>
        ) : null}
        {description ? (
          <View
            style={textBy ? { borderLeftWidth: 2, borderLeftColor: theme.line2, paddingLeft: 12, gap: 6 } : { gap: 6 }}
          >
            {textBy ? (
              <Txt variant='caption' tone='secondary' showsHidden>
                {t`Written by ${textBy}`}
              </Txt>
            ) : null}
            <Markdown text={withHiddenNamed(description)} />
          </View>
        ) : quote ? null : (
          <Txt variant='meta' tone='secondary'>{t`It has only its title.`}</Txt>
        )}
        {descriptionTruncated ? (
          <Txt variant='caption' tone='secondary'>{t`The text is cut short here. See the rest on the computer.`}</Txt>
        ) : null}
        {attached.length > 0 ? (
          <Txt variant='caption' tone='secondary'>{t`Attached: ${attached.join(', ')}`}</Txt>
        ) : null}
      </View>
    </>
  )
}

type AboutProps = { detail: JobDetail; project: ProjectView | undefined; modelText: string | null; now: number }

export function JobAbout({ detail, project, modelText, now }: AboutProps) {
  const { t } = useLingui()
  const { card, recipeLabel, reviewWanted, after, startAt, branch, base, review, origin } = detail
  const { workedMs, costUsd, wave, threadId, subThreads } = card
  const spent = [workedMs > 0 ? roundDuration(t, workedMs) : null, costUsd === null ? null : costText(costUsd)]
    .filter((part) => part !== null)
    .join(' · ')
  return (
    <>
      <SectionTitle title={t`Settings`} />
      <View style={{ paddingHorizontal: 17 }}>
        <Setting label={t`Project`}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <ProjectIcon project={project} size={14} />
            <Txt variant='meta' style={{ flexShrink: 1 }}>
              {project?.name ?? t`No project`}
            </Txt>
          </View>
        </Setting>
        <Setting label={t`Kind`}>{card.kindLabel}</Setting>
        <Setting label={t`Recipe`}>{recipeLabel}</Setting>
        <Setting label={t`Review`}>{reviewWanted ? t`Another agent reads the change` : t`Not asked for`}</Setting>
        <Setting label={t`Agent`}>{modelText ?? t`The usual one`}</Setting>
        {wave === null ? null : <Setting label={t`Starts`}>{t`In wave ${wave}`}</Setting>}
        {startAt === null ? null : <Setting label={t`Starts`}>{whenText(t, startAt, now)}</Setting>}
        {after.length > 0 ? (
          <Setting label={t`After`}>
            <View style={{ gap: 2 }}>
              {after.map(({ jobId: id, title }) => (
                <Pressable
                  key={id}
                  onPress={() => openJob(id)}
                  accessibilityRole='link'
                  hitSlop={6}
                  style={({ pressed }) => ({ minHeight: 32, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
                >
                  <Txt variant='meta' tone='tint' numberOfLines={2}>
                    {title}
                  </Txt>
                </Pressable>
              ))}
            </View>
          </Setting>
        ) : null}
        {origin ? (
          <Setting label={t`Comes from`}>
            <Origin origin={origin} />
          </Setting>
        ) : null}
        {branch ? <Setting label={t`Branch`}>{branch}</Setting> : null}
        {base ? <Setting label={t`Began on`}>{base}</Setting> : null}
        {spent ? <Setting label={t`Spent`}>{spent}</Setting> : null}
      </View>
      {threadId !== null || review?.threadId ? <SectionTitle title={t`Threads`} /> : null}
      {threadId === null ? null : (
        <Row
          leading={<StatusRing state={card.open ? 'working' : 'idle'} size={15} decorative />}
          title={t`Its thread`}
          detail={
            subThreads > 0 ? t`${plural(subThreads, { one: '# sub-thread', other: '# sub-threads' })}` : undefined
          }
          trailing={<Chevron />}
          onPress={() => openThread(threadId)}
        />
      )}
    </>
  )
}

export function JobTimeline({ detail, now }: { detail: JobDetail; now: number }) {
  const { t } = useLingui()
  const { timeline } = detail
  if (timeline.length === 0) return null
  return (
    <>
      <SectionTitle title={t`What happened`} />
      <View style={{ paddingHorizontal: 17, gap: 8 }}>
        {timeline.map(({ at, text }, index) => (
          <View key={index} style={{ gap: 1 }}>
            <Txt variant='small'>{text}</Txt>
            <Txt variant='caption' tone='secondary'>
              {whenText(t, at, now)}
            </Txt>
          </View>
        ))}
      </View>
    </>
  )
}
