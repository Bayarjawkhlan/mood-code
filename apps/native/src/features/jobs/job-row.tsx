import { memo } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobCard, JobTag, JobTagKind, ProjectView } from '@mood-code/protocol'

import { Icon, type IconName } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { accessLabel } from '@/features/bots/labels'
import { LineCounts } from '@/features/git/line-counts'
import { hasBegun, stageNow } from '@/features/jobs/board'
import { JobMenu } from '@/features/jobs/job-menu'
import { jobRing } from '@/features/jobs/labels'
import { StageBars } from '@/features/jobs/stages'
import { costText } from '@/features/jobs/times'
import { openJob } from '@/lib/open-thread'
import { roundDuration } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

// What a row says beside its reason. The rest is on the job's screen.
const ROW_TAGS: Partial<Record<JobTagKind, IconName>> = {
  askedBy: 'person',
  textBy: 'pencil',
  overlap: 'overlap',
  checkInputs: 'warning',
  mayAsk: 'hand',
  onBase: 'warning'
}

const rowTags = (tags: readonly JobTag[]) =>
  tags.flatMap((tag) => {
    const icon = ROW_TAGS[tag.kind]
    return icon ? [{ ...tag, icon }] : []
  })

function TagLine({ icon, text, warn }: { icon: IconName; text: string; warn: boolean }) {
  const theme = useTheme()
  const color = warn ? theme.warn : theme.textSecondary
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      <Icon name={icon} size={12} color={color} style={{ marginTop: 2.5 }} />
      <Txt variant='caption' color={color} numberOfLines={2} style={{ flex: 1 }}>
        {text}
      </Txt>
    </View>
  )
}

type Props = { card: JobCard; project: ProjectView | undefined }

export const JobRow = memo(function JobRow({ card, project }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const { reason, note, stages, added, removed, workedMs, costUsd } = card
  const isFinished = card.group === 'finished'
  const cost = costUsd === null ? null : costText(costUsd)
  const spent = [workedMs > 0 ? roundDuration(t, workedMs) : null, cost].filter((part) => part !== null).join(' · ')
  const showStages = !isFinished && hasBegun(stages)
  const text = reason?.text ?? note
  const place = `${project?.name ?? t`No project`} · ${card.kindLabel}`

  const access = card.askedBy ? accessLabel(t, card.askedBy.access) : null
  // Who asked decides what the agent may do, so the row says both.
  const tags = rowTags(card.tags).map((tag) =>
    tag.kind === 'askedBy' && access !== null
      ? { ...tag, text: `${tag.text} · ${access}`, warn: tag.warn || card.askedBy?.access === 'full' }
      : tag
  )

  const spoken = [
    card.title,
    place,
    text,
    ...tags.map((tag) => tag.text),
    showStages ? stageNow(stages)?.label : null,
    spent
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <View>
      <View style={{ flexDirection: 'row' }}>
        <Pressable
          onPress={() => openJob(card.id)}
          accessibilityRole='button'
          accessibilityLabel={spoken}
          accessibilityHint={t`Opens the job`}
          style={({ pressed }) => ({
            flex: 1,
            paddingLeft: 17,
            paddingTop: 13,
            paddingBottom: 13,
            gap: 5,
            backgroundColor: pressed ? theme.surfaceGroup : theme.background
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ProjectIcon project={project} size={14} />
            <Txt variant='meta' tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
              {place}
            </Txt>
          </View>
          <Txt variant='rowTitle' weight='medium' tone={isFinished ? 'secondary' : 'primary'} numberOfLines={3}>
            {card.title}
          </Txt>
          {text ? (
            <View style={{ flexDirection: 'row', gap: 7 }}>
              {isFinished ? null : (
                <View style={{ paddingTop: 3 }}>
                  <StatusRing state={jobRing(card)} size={13} decorative />
                </View>
              )}
              <Txt
                variant='small'
                color={reason?.warn ? theme.warn : theme.textSecondary}
                numberOfLines={3}
                style={{ flex: 1 }}
              >
                {text}
              </Txt>
            </View>
          ) : null}
          {tags.map(({ kind, icon, text: tagText, warn }) => (
            <TagLine key={`${kind}:${tagText}`} icon={icon} text={tagText} warn={warn} />
          ))}
          {showStages || spent || added + removed > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12, rowGap: 4 }}>
              {showStages ? <StageBars stages={stages} /> : null}
              {spent ? (
                <Txt variant='caption' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
                  {spent}
                </Txt>
              ) : null}
              {added + removed > 0 ? <LineCounts added={added} removed={removed} /> : null}
            </View>
          ) : null}
        </Pressable>
        <JobMenu card={card}>
          <View
            accessible
            accessibilityRole='button'
            accessibilityLabel={t`Job actions`}
            style={{ width: 52, height: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name='ellipsis' size={17} color={theme.textSecondary} />
          </View>
        </JobMenu>
      </View>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 17 }} />
    </View>
  )
})
