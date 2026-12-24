import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { useEnvironments } from '@/features/environments/store'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { useWorkspace } from '@/features/workspace/store'
import type { LinkedPullRequest, Project } from '@/features/workspace/types'
import { activityTime, helpersRunningLabel } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { planRow } from '../row-layout'
import { rowHeight } from '../utils'
import { THREAD_ROW_CLASS, ThreadRowContent, shownItems } from './thread-row-content'
import type { ThreadRowView } from './thread-row-content'

const MINUTE = 60_000

type Sample = Pick<ThreadRowView, 'ring'> & {
  title: MessageDescriptor
  minutes: number | null
  // `branch` says whether a branch row above would already show it.
  branch?: { name: string; isGrouped?: boolean }
  pullRequest?: Pick<LinkedPullRequest, 'number' | 'state'>
  isUnread?: boolean
  isPinned?: boolean
  isParked?: boolean
  depth?: number
  helpers?: number
  agent?: ThreadRowView['agent']
  changes?: ThreadRowView['changes']
}

const SAMPLES: ReadonlyArray<Sample> = [
  {
    ring: 'working',
    title: msg`Retry failed uploads after a lost connection`,
    minutes: null,
    branch: { name: 'mood/retry-uploads-4c1' },
    pullRequest: { number: 128, state: 'open' },
    helpers: 2,
    changes: { added: 184, removed: 37 }
  },
  {
    ring: 'subThread',
    title: msg`Write the upload tests`,
    minutes: 3,
    depth: 1,
    branch: { name: 'mood/upload-tests-9aa', isGrouped: true }
  },
  { ring: 'needsYou', title: msg`Which date format should reports use?`, minutes: 6, agent: 'codex' },
  {
    ring: 'needsYou',
    title: msg`Run the database migration`,
    minutes: 9,
    branch: { name: 'mood/migrate-orders-b07', isGrouped: true },
    changes: { added: 21, removed: 4 }
  },
  {
    ring: 'doneUnread',
    title: msg`Speed up the search page`,
    minutes: 24,
    isUnread: true,
    isPinned: true,
    pullRequest: { number: 121, state: 'merged' },
    changes: { added: 62, removed: 90 }
  },
  { ring: 'failed', title: msg`Upgrade the build tools`, minutes: 130, agent: 'codex' },
  { ring: 'snoozed', title: msg`Tidy the settings page`, minutes: 1500, isParked: true },
  {
    ring: 'read',
    title: msg`Fix the login redirect`,
    minutes: 4300,
    isParked: true,
    branch: { name: 'mood/login-redirect-2fe' }
  }
]

const NO_PROJECTS: ReadonlyArray<Project> = []

export const ThreadRowPreview = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const width = useLayout((state) => state.railWidth)
  const layout = useSettings((state) => state.rowLayout)
  const spacing = useSettings((state) => state.rowSpacing)
  const threadTimes = useSettings((state) => state.threadTimes)
  const projects = useWorkspace((state) => (state.projects.length > 0 ? state.projects : NO_PROJECTS))
  const hasEnvironments = useEnvironments((state) => state.environments.length > 0)

  const project = useMemo(() => projects.find((candidate) => candidate.archived !== true) ?? null, [projects])
  return (
    <div
      role='img'
      aria-label={t`Sample threads as the sidebar shows them`}
      className='flex max-h-72 justify-center overflow-y-auto border border-line bg-rail py-2'
    >
      <div inert className='h-max min-w-0 shrink px-2 text-sidebar-foreground' style={{ width }}>
        {SAMPLES.map((sample) => {
          const { helpers = 0, branch, pullRequest } = sample
          const view: ThreadRowView = {
            ring: sample.ring,
            title: translate(sample.title),
            isUnread: sample.isUnread === true,
            time: sample.minutes === null ? t`now` : activityTime(now - sample.minutes * MINUTE, now, threadTimes),
            timer: null,
            isPinned: sample.isPinned === true,
            pullRequest: pullRequest
              ? {
                  ...pullRequest,
                  repo: '',
                  url: '',
                  itemId: null,
                  linkedAt: 0,
                  title: null,
                  author: null,
                  createdAt: null
                }
              : null,
            unmerged: undefined,
            helpers: helpers > 0 ? { count: helpers, label: helpersRunningLabel(helpers, 0) } : null,
            branch: branch && (branch.isGrouped !== true || layout.forms.branch === 'always') ? branch.name : null,
            project,
            projectName: project?.name ?? t`No project`,
            agent: sample.agent ?? 'claude',
            choice: null,
            computer: hasEnvironments ? t`This Mac` : null,
            changes: sample.changes ?? null
          }
          const plan = planRow(layout, shownItems(view))
          return (
            <div
              key={sample.title.id}
              className={cn(THREAD_ROW_CLASS, sample.isParked && 'text-muted-foreground')}
              style={{
                paddingLeft: `${0.5 + (sample.depth ?? 0) * 0.875}rem`,
                ...rowHeight(plan, layout.forms, spacing)
              }}
            >
              <ThreadRowContent plan={plan} forms={layout.forms} sameHeight={layout.sameHeight} view={view} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
