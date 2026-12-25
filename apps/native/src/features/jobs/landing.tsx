import type { ReactNode } from 'react'

import { View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { JobLandingBranch, JobMergeRecord, JobProject, ProjectView } from '@mood-code/protocol'

import { Button } from '@/components/button'
import { ProjectIcon } from '@/components/project-icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { cancelBranchMerge, keepMerge, openMergeAll, undoMerge } from '@/features/jobs/actions'
import { timeAgo } from '@/lib/time'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

function Line({
  title,
  detail,
  warn,
  ring,
  children
}: {
  title: string
  detail?: string | null
  warn?: string | null
  ring?: boolean
  children?: ReactNode
}) {
  const theme = useTheme()
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 9 }}>
        {ring ? (
          <View style={{ paddingTop: 3 }}>
            <StatusRing state='working' size={13} decorative />
          </View>
        ) : null}
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant='small' weight='medium'>
            {title}
          </Txt>
          {detail ? (
            <Txt variant='caption' tone='secondary' numberOfLines={3}>
              {detail}
            </Txt>
          ) : null}
          {warn ? (
            <Txt variant='caption' color={theme.warn} selectable>
              {warn}
            </Txt>
          ) : null}
        </View>
      </View>
      {children ? <View style={{ flexDirection: 'row', gap: 8 }}>{children}</View> : null}
    </View>
  )
}

function LastMerge({ projectId, record, now }: { projectId: string; record: JobMergeRecord; now: number }) {
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const { target, commit, undoing, problem } = record
  const ago = timeAgo(t, record.at, now)
  const jobs = record.jobs.map((job) => job.title).join(', ')
  if (undoing) return <Line ring title={t`Undoing the merge into ${target}…`} detail={jobs} />
  return (
    <Line title={t`Merged into ${target} ${ago}`} detail={jobs} warn={problem}>
      <Button
        label={problem ? t`Undo again` : t`Undo…`}
        fill
        disabled={!connected}
        onPress={() => void undoMerge(projectId, commit, target)}
      />
      <Button label={t`Keep it`} fill disabled={!connected} onPress={() => void keepMerge(projectId, commit)} />
    </Line>
  )
}

function Branch({ projectId, landing }: { projectId: string; landing: JobLandingBranch }) {
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const { branch, base, jobs, merging, problem } = landing
  const count = t`${plural(jobs, { one: '# job', other: '# jobs' })}`
  return (
    <Line
      ring={merging}
      title={merging ? t`Merging ${branch} into ${base}…` : branch}
      detail={merging ? count : t`${count} for ${base}`}
      warn={problem}
    >
      {merging ? (
        <Button
          label={t`Do not merge`}
          fill
          disabled={!connected}
          onPress={() => void cancelBranchMerge(projectId, branch)}
        />
      ) : (
        <Button label={t`Merge…`} fill disabled={!connected} onPress={() => openMergeAll(projectId, branch)} />
      )}
    </Line>
  )
}

const hasSomething = ({ ready, canMergeAll, merging, landingBranches, lastMerge }: JobProject) =>
  (canMergeAll && ready > 0) || merging !== null || landingBranches.length > 0 || lastMerge !== null

type Props = { project: JobProject; view: ProjectView | undefined; now: number }

export function LandingCard({ project, view, now }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const { projectId, ready, canMergeAll, merging, landingBranches, lastMerge } = project
  if (!hasSomething(project)) return null
  const mergingTitle = merging?.title
  return (
    <View
      style={{
        marginHorizontal: 16,
        padding: 14,
        gap: 14,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <ProjectIcon project={view} size={14} />
        <Txt variant='meta' tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
          {`${view?.name ?? t`Project`} · ${project.modeLabel}`}
        </Txt>
      </View>
      {mergingTitle !== undefined ? <Line ring title={t`Merging “${mergingTitle}”…`} /> : null}
      {canMergeAll && ready > 0 ? (
        <Line title={t`${plural(ready, { one: '# job is ready to merge', other: '# jobs are ready to merge' })}`}>
          <Button
            label={ready === 1 ? t`Merge it…` : t`Merge all…`}
            kind='primary'
            fill
            disabled={!connected}
            onPress={() => openMergeAll(projectId, null)}
          />
        </Line>
      ) : null}
      {landingBranches.map((landing) => (
        <Branch key={landing.branch} projectId={projectId} landing={landing} />
      ))}
      {lastMerge ? <LastMerge projectId={projectId} record={lastMerge} now={now} /> : null}
    </View>
  )
}
