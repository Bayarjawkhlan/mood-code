import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { useEnvironments } from '@/features/environments/store'
import { IssueMarkdown } from '@/features/issues/components/issue-markdown'
import { LabelChip } from '@/features/issues/components/label-chip'
import { threadRingState } from '@/features/sidebar/utils'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { CheckState, PrAction, PrCheck, PrDetail, ReviewState } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleMinusIcon,
  CircleSlashIcon,
  CircleXIcon,
  EyeIcon,
  FileDiffIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  ThumbsUpIcon
} from 'lucide-react'
import { CHECK_STATE_LABELS, REVIEW_STATE_LABELS } from '../constants'
import { samePullRequest } from '../links'
import { failedRunIds } from '../utils'
import { PickPopover } from './pick-popover'

type PrSummaryTabProps = {
  pr: PrDetail
  busy: PrAction['type'] | null
  onAction: (action: PrAction) => Promise<boolean>
}

export const PrSummaryTab = ({ pr, busy, onAction }: PrSummaryTabProps) => {
  const { t } = useLingui()

  const isEditable = pr.state === 'open' || pr.state === 'draft'
  const reviewers = pr.reviewers.map((reviewer) => reviewer.login)
  const labels = pr.labels.map((label) => label.name)
  return (
    <ScrollArea className='h-full [&_[data-slot=scroll-area-viewport]>div]:block!'>
      <div className='flex flex-col gap-6 px-6 py-4 lg:flex-row-reverse lg:items-start'>
        <aside className='flex shrink-0 flex-col gap-5 lg:w-72'>
          <SideSection
            title={t`Reviewers`}
            action={
              isEditable ? (
                <PickPopover
                  label={t`Edit reviewers`}
                  selected={reviewers}
                  disabled={busy !== null}
                  load={() =>
                    ipc
                      .prReviewerCandidates(pr.repo)
                      .then((logins) => logins.filter((login) => login !== pr.author).map((value) => ({ value })))
                  }
                  onToggle={(login, isPicked) =>
                    void onAction({
                      type: 'editReviewers',
                      add: isPicked ? [login] : [],
                      remove: isPicked ? [] : [login]
                    })
                  }
                />
              ) : null
            }
          >
            {pr.reviewers.length === 0 ? (
              <span className='text-xs text-muted-foreground'>
                <Trans>No reviewers</Trans>
              </span>
            ) : (
              pr.reviewers.map((reviewer) => (
                <span key={reviewer.login} className='flex min-w-0 items-center gap-2 text-sm'>
                  <span className='min-w-0 flex-1 truncate'>{reviewer.login}</span>
                  <ReviewStateIcon state={reviewer.state} />
                </span>
              ))
            )}
          </SideSection>
          <SideSection
            title={t`Labels`}
            action={
              isEditable ? (
                <PickPopover
                  label={t`Edit labels`}
                  selected={labels}
                  disabled={busy !== null}
                  load={() =>
                    ipc
                      .prLabels(pr.repo)
                      .then((found) => found.map((label) => ({ value: label.name, color: label.color })))
                  }
                  onToggle={(label, isPicked) =>
                    void onAction({ type: 'editLabels', add: isPicked ? [label] : [], remove: isPicked ? [] : [label] })
                  }
                />
              ) : null
            }
          >
            {pr.labels.length === 0 ? (
              <span className='text-xs text-muted-foreground'>
                <Trans>No labels</Trans>
              </span>
            ) : (
              <div className='flex flex-wrap gap-1'>
                {pr.labels.map((label) => (
                  <LabelChip key={label.name} label={label} />
                ))}
              </div>
            )}
          </SideSection>
          <BranchThreads pr={pr} />
        </aside>
        <div className='flex min-w-0 flex-1 flex-col gap-6'>
          <section aria-label={t`Description`} className='rounded-lg border p-4'>
            <IssueMarkdown text={pr.body} />
          </section>
          <ChecksSection pr={pr} busy={busy} onAction={onAction} />
        </div>
      </div>
    </ScrollArea>
  )
}

type SideSectionProps = { title: string; action: React.ReactNode; children: React.ReactNode }

const SideSection = ({ title, action, children }: SideSectionProps) => (
  <section aria-label={title} className='flex flex-col gap-2'>
    <div className='flex h-6 items-center justify-between'>
      <h3 className='label'>{title}</h3>
      {action}
    </div>
    {children}
  </section>
)

const ReviewStateIcon = ({ state }: { state: ReviewState }) => {
  const translate = useTranslate()
  const label = translate(REVIEW_STATE_LABELS[state])
  switch (state) {
    case 'requested':
      return <EyeIcon role='img' aria-label={label} className='size-3.5 shrink-0 text-amber-500' />
    case 'approved':
      return <ThumbsUpIcon role='img' aria-label={label} className='size-3.5 shrink-0 text-git-added' />
    case 'changesRequested':
      return <FileDiffIcon role='img' aria-label={label} className='size-3.5 shrink-0 text-git-deleted' />
    case 'commented':
      return <MessageSquareIcon role='img' aria-label={label} className='size-3.5 shrink-0 text-muted-foreground' />
    case 'dismissed':
      return <CircleSlashIcon role='img' aria-label={label} className='size-3.5 shrink-0 text-muted-foreground' />
  }
}

const CheckIcon = ({ state, className }: { state: CheckState; className?: string }) => {
  const translate = useTranslate()
  const label = translate(CHECK_STATE_LABELS[state])
  const classes = cn('size-4 shrink-0', className)
  switch (state) {
    case 'pending':
      return <CircleDotIcon role='img' aria-label={label} className={cn(classes, 'text-amber-500')} />
    case 'passed':
      return <CircleCheckIcon role='img' aria-label={label} className={cn(classes, 'text-git-added')} />
    case 'failed':
      return <CircleXIcon role='img' aria-label={label} className={cn(classes, 'text-git-deleted')} />
    case 'skipped':
      return <CircleMinusIcon role='img' aria-label={label} className={cn(classes, 'text-muted-foreground')} />
    case 'neutral':
      return <CircleDashedIcon role='img' aria-label={label} className={cn(classes, 'text-muted-foreground')} />
    case 'cancelled':
      return <CircleSlashIcon role='img' aria-label={label} className={cn(classes, 'text-muted-foreground')} />
  }
}

const ChecksSummary = ({ checks }: { checks: ReadonlyArray<PrCheck> }) => {
  const { t } = useLingui()
  const total = checks.length
  const running = checks.filter((check) => check.state === 'pending').length
  const failed = checks.filter((check) => check.state === 'failed').length
  const passed = checks.filter((check) => check.state === 'passed').length
  const text =
    running > 0
      ? t`${running} of ${total} running`
      : failed > 0
        ? t`${failed} of ${total} failed`
        : t`${passed} of ${total} passed`
  return <span className='text-xs text-muted-foreground tabular-nums'>{text}</span>
}

type ChecksSectionProps = PrSummaryTabProps

const ChecksSection = ({ pr, busy, onAction }: ChecksSectionProps) => {
  const { t } = useLingui()

  const failedRuns = failedRunIds(pr.checks)
  return (
    <section aria-label={t`Checks`} className='flex flex-col gap-2'>
      <div className='flex h-7 items-center gap-2'>
        <h3 className='label'>
          <Trans>Checks</Trans>
        </h3>
        {pr.checks.length > 0 ? <ChecksSummary checks={pr.checks} /> : null}
        {failedRuns.length > 0 ? (
          <Button
            size='sm'
            variant='outline'
            className='ml-auto h-7'
            disabled={busy !== null}
            onClick={() => void onAction({ type: 'rerunFailed', runIds: failedRuns })}
          >
            {busy === 'rerunFailed' ? <Spinner /> : <RotateCcwIcon />}
            <Trans>Re-run failed</Trans>
          </Button>
        ) : null}
      </div>
      {pr.checks.length === 0 ? (
        <p className='text-xs text-muted-foreground'>
          <Trans>No checks ran on this pull request.</Trans>
        </p>
      ) : (
        <ul className='flex flex-col rounded-lg border'>
          {pr.checks.map((check, index) => (
            <li key={`${check.name}-${index}`} className='border-b last:border-b-0'>
              <button
                type='button'
                disabled={check.url === null}
                onClick={() => check.url && void openUrl(check.url)}
                className='flex w-full items-center gap-2 px-3 py-2 text-left text-sm focus-ring enabled:hover:bg-accent/60'
              >
                <CheckIcon state={check.state} />
                <span className='min-w-0 flex-1 truncate'>
                  {check.workflow ? <span className='text-muted-foreground'>{check.workflow} / </span> : null}
                  {check.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const BranchThreads = ({ pr }: { pr: PrDetail }) => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)
  const threads = useWorkspace((state) => state.threads)

  const shown = threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      (thread.pullRequests?.some((link) => samePullRequest(link, pr)) === true ||
        thread.worktree?.branch === pr.headRef)
  )
  const { headRef, number } = pr
  return (
    <SideSection title={t`Threads on this branch`} action={null}>
      {shown.length === 0 ? (
        <span className='text-xs text-muted-foreground'>
          <Trans>No thread works on {headRef}.</Trans>
        </span>
      ) : (
        <>
          <ul className='flex flex-col gap-1'>
            {shown.map((thread) => {
              const where =
                thread.environmentId === undefined
                  ? t`This Mac`
                  : (environments.find((environment) => environment.id === thread.environmentId)?.name ?? '')
              return (
                <li key={thread.id}>
                  <button
                    type='button'
                    onClick={() => openThreadById(thread.id)}
                    className='flex w-full min-w-0 items-center gap-2 rounded-[3px] py-0.5 text-left text-[13px] focus-ring hover:text-foreground'
                  >
                    <StatusRing state={threadRingState(thread, false)} />
                    <span className='min-w-0 flex-1 truncate'>{thread.title}</span>
                    <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>{where}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p className='text-xs text-muted-foreground'>
            <Trans>
              A thread on {headRef} links here. Its row in the sidebar shows #{number}.
            </Trans>
          </p>
        </>
      )}
    </SideSection>
  )
}
