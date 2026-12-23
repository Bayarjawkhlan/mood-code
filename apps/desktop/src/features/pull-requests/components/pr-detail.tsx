import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatCount } from '@/features/git/utils'
import { timeAgo } from '@/features/issues/utils'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useDateFormat } from '@/lib/dates'
import { ipc } from '@/lib/ipc'
import type { PrAction, PrDetail, PrRef } from '@/lib/ipc'
import {
  CopyIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  LinkIcon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  RotateCcwIcon
} from 'lucide-react'
import { LIST_REFRESH_MS } from '../constants'
import type { PrTab } from '../types'
import { errorText, failedRunIds, repoName, runPrAction } from '../utils'
import { MergeDialog } from './merge-dialog'
import { PrCodeTab } from './pr-code-tab'
import { PrStateBadge } from './pr-state-icon'
import { PrSummaryTab } from './pr-summary-tab'
import { PrTimelineTab } from './pr-timeline-tab'

type Load = { token: number } & ({ status: 'ready'; pr: PrDetail } | { status: 'failed'; message: string })

type PrDetailViewProps = { pr: PrRef; root: string | null }

export const PrDetailView = ({ pr, root }: PrDetailViewProps) => {
  const { t } = useLingui()

  const [reloads, setReloads] = useState(0)
  const [load, setLoad] = useState<Load | null>(null)
  const [tab, setTab] = useState<PrTab>('summary')
  const [busy, setBusy] = useState<PrAction['type'] | null>(null)
  const [isMergeOpen, setMergeOpen] = useState(false)
  const [isDirtyCheckout, setDirtyCheckout] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let isCurrent = true
    ipc
      .prView(pr.repo, pr.number)
      .then((detail) => {
        if (!isCurrent) return
        setNow(Date.now())
        setLoad({ token: reloads, status: 'ready', pr: detail })
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoad({ token: reloads, status: 'failed', message: errorText(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [pr.repo, pr.number, reloads])

  useEffect(() => {
    const timer = setInterval(() => setReloads((count) => count + 1), LIST_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])

  const handleAction = async (action: PrAction) => {
    if (busy !== null) return false
    setBusy(action.type)
    const isDone = await runPrAction(pr, action, action.type === 'checkout' ? root : null)
    setBusy(null)
    setReloads((count) => count + 1)
    return isDone
  }

  const handleMerge = async (action: Extract<PrAction, { type: 'merge' }>) => {
    if (!(await handleAction(action))) return
    useSettings.getState().update({ lastMergeMethod: action.method })
    setMergeOpen(false)
  }

  const handleCheckout = async () => {
    if (root === null) return
    const status = await ipc.gitStatus(root).catch(() => null)
    if (status && status.files.length > 0) setDirtyCheckout(true)
    else void handleAction({ type: 'checkout' })
  }

  if (load === null) {
    return (
      <div className='flex flex-col gap-3 p-4'>
        <Skeleton className='h-5 w-1/3' />
        <Skeleton className='h-7 w-2/3' />
        <Skeleton className='h-4 w-1/2' />
        <Skeleton className='h-40 w-full' />
      </div>
    )
  }
  if (load.status === 'failed') {
    return (
      <div className='flex flex-col items-start gap-3 p-4'>
        <p className='text-sm text-destructive select-text'>{load.message}</p>
        <Button size='sm' variant='outline' onClick={() => setReloads((count) => count + 1)}>
          <RotateCcwIcon />
          <Trans>Retry</Trans>
        </Button>
      </div>
    )
  }

  const detail = load.pr
  const isRefreshing = load.token !== reloads
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <PrHeader
        pr={detail}
        root={root}
        now={now}
        busy={busy}
        isRefreshing={isRefreshing}
        onAction={(action) => void handleAction(action)}
        onMerge={() => setMergeOpen(true)}
        onCheckout={() => void handleCheckout()}
        onRefresh={() => setReloads((count) => count + 1)}
      />
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as PrTab)}
        className='flex min-h-0 flex-1 flex-col gap-0'
      >
        <div className='shrink-0 border-b px-6'>
          <TabsList variant='line'>
            <TabsTrigger value='summary'>
              <Trans>Summary</Trans>
            </TabsTrigger>
            <TabsTrigger value='timeline'>
              <Trans>Timeline</Trans>
              <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{detail.timeline.length}</span>
            </TabsTrigger>
            <TabsTrigger value='code'>
              <Trans>Code</Trans>
              <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{detail.changedFiles}</span>
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value='summary' className='min-h-0 flex-1'>
          <PrSummaryTab pr={detail} busy={busy} onAction={handleAction} />
        </TabsContent>
        <TabsContent value='timeline' className='min-h-0 flex-1'>
          <PrTimelineTab pr={detail} busy={busy} onAction={handleAction} />
        </TabsContent>
        <TabsContent value='code' className='min-h-0 flex-1'>
          <PrCodeTab pr={detail} root={root} />
        </TabsContent>
      </Tabs>
      {isMergeOpen ? (
        <MergeDialog
          pr={detail}
          isBusy={busy === 'merge'}
          onMerge={(action) => void handleMerge(action)}
          onClose={() => setMergeOpen(false)}
        />
      ) : null}
      <AlertDialog open={isDirtyCheckout} onOpenChange={setDirtyCheckout}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Check out with uncommitted changes?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {t`The project folder has changes that are not committed. gh carries them over to the pull request's branch, or stops if they clash with it.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleAction({ type: 'checkout' })}>
              <Trans>Check out anyway</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

type PrHeaderProps = {
  pr: PrDetail
  root: string | null
  now: number
  busy: PrAction['type'] | null
  isRefreshing: boolean
  onAction: (action: PrAction) => void
  onMerge: () => void
  onCheckout: () => void
  onRefresh: () => void
}

const PrHeader = ({ pr, root, now, busy, isRefreshing, onAction, onMerge, onCheckout, onRefresh }: PrHeaderProps) => {
  const { t } = useLingui()
  useDateFormat()
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.path === root) ?? null)

  const { author, number, changedFiles, baseRef, headRef } = pr
  const age = timeAgo(pr.updatedAt, now)
  const checkout = `gh pr checkout ${pr.number}`
  const commits = pr.timeline.filter((entry) => entry.type === 'commit').length
  const isOpen = pr.state === 'open' || pr.state === 'draft'
  const canMerge = pr.merge.canMerge && (pr.merge.squash || pr.merge.merge || pr.merge.rebase)
  const failedRuns = failedRunIds(pr.checks)
  const isBusy = busy !== null
  const added = formatCount(pr.additions)
  const deleted = formatCount(pr.deletions)
  const login = author ?? '?'
  const mergeText = plural(commits, {
    one: `${login} wants to merge # commit into`,
    other: `${login} wants to merge # commits into`
  })
  return (
    <header className='flex shrink-0 flex-col gap-2 px-6 pt-4 pb-3'>
      <div className='flex items-center gap-2 text-[13px]'>
        <PrStateBadge state={pr.state} />
        <ProjectAvatar project={project} size='sm' />
        <span className='truncate text-fg2'>{project?.name ?? repoName(pr.repo)}</span>
        <span className='font-mono text-muted-foreground tabular-nums'>#{number}</span>
        <div className='ml-auto flex items-center gap-1.5'>
          <span className='font-mono text-[11px] text-muted-foreground'>{t`updated ${age}`}</span>
          <IconTooltip label={t`Refresh`}>
            <Button size='icon-sm' variant='ghost' aria-label={t`Refresh pull request`} onClick={onRefresh}>
              <RefreshCwIcon className={isRefreshing ? 'animate-spin' : undefined} />
            </Button>
          </IconTooltip>
          <Button size='sm' variant='outline' onClick={() => void openUrl(pr.url)}>
            <ExternalLinkIcon />
            <Trans>Open on GitHub</Trans>
          </Button>
          {pr.state === 'draft' ? (
            <Button size='sm' variant='outline' disabled={isBusy} onClick={() => onAction({ type: 'ready' })}>
              {busy === 'ready' ? <Spinner /> : <GitPullRequestIcon />}
              <Trans>Ready for review</Trans>
            </Button>
          ) : null}
          {pr.state === 'open' ? (
            <Button size='sm' disabled={isBusy || !canMerge} onClick={onMerge}>
              {busy === 'merge' ? <Spinner /> : <GitMergeIcon />}
              <Trans>Merge…</Trans>
            </Button>
          ) : null}
          <DropdownMenu>
            <IconTooltip label={t`Pull request actions`}>
              <DropdownMenuTrigger asChild>
                <Button size='icon-sm' variant='outline' aria-label={t`Pull request actions`}>
                  {isBusy ? <Spinner /> : <MoreHorizontalIcon />}
                </Button>
              </DropdownMenuTrigger>
            </IconTooltip>
            <DropdownMenuContent align='end' className='min-w-56'>
              <DropdownMenuItem onSelect={() => void openUrl(pr.url)}>
                <ExternalLinkIcon />
                <Trans>Open on GitHub</Trans>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyToClipboard(pr.url, t`Link`)}>
                <LinkIcon />
                <Trans>Copy link</Trans>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={isBusy || root === null || pr.state === 'merged'} onSelect={onCheckout}>
                <GitBranchIcon />
                {root === null ? (
                  t`Check out (no local project)`
                ) : (
                  <span className='flex flex-col'>
                    <Trans>Check out</Trans>
                    <span className='font-mono text-[11px] text-muted-foreground'>{t`into ${root}`}</span>
                  </span>
                )}
              </DropdownMenuItem>
              {isOpen ? (
                <DropdownMenuItem disabled={isBusy} onSelect={() => onAction({ type: 'updateBranch' })}>
                  <RefreshCwIcon />
                  <Trans>Update branch</Trans>
                </DropdownMenuItem>
              ) : null}
              {pr.state === 'open' ? (
                <DropdownMenuItem disabled={isBusy} onSelect={() => onAction({ type: 'draft' })}>
                  <GitPullRequestDraftIcon />
                  <Trans>Convert to draft</Trans>
                </DropdownMenuItem>
              ) : null}
              {pr.state === 'draft' ? (
                <DropdownMenuItem disabled={isBusy} onSelect={() => onAction({ type: 'ready' })}>
                  <GitPullRequestIcon />
                  <Trans>Ready for review</Trans>
                </DropdownMenuItem>
              ) : null}
              {failedRuns.length > 0 ? (
                <DropdownMenuItem
                  disabled={isBusy}
                  onSelect={() => onAction({ type: 'rerunFailed', runIds: failedRuns })}
                >
                  <RotateCcwIcon />
                  <Trans>Re-run failed checks</Trans>
                </DropdownMenuItem>
              ) : null}
              {isOpen ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant='destructive'
                    disabled={isBusy}
                    onSelect={() => onAction({ type: 'close' })}
                  >
                    <GitPullRequestClosedIcon />
                    <Trans>Close pull request</Trans>
                  </DropdownMenuItem>
                </>
              ) : null}
              {pr.state === 'closed' ? (
                <DropdownMenuItem disabled={isBusy} onSelect={() => onAction({ type: 'reopen' })}>
                  <GitPullRequestIcon />
                  <Trans>Reopen pull request</Trans>
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <h1 className='text-xl leading-snug font-semibold text-foreground select-text'>{pr.title}</h1>
      <div className='flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-fg2'>
        <span>{mergeText}</span>
        <span className='flex min-w-0 items-center gap-1.5 font-mono text-[12px]'>
          <span className='truncate rounded-[3px] border px-1.5 py-0.5 text-foreground'>{baseRef}</span>
          <span aria-hidden className='text-muted-foreground'>
            ←
          </span>
          <span className='truncate rounded-[3px] border px-1.5 py-0.5 text-foreground'>{headRef}</span>
        </span>
        <button
          type='button'
          onClick={() => void copyToClipboard(checkout, t`Command`)}
          className='flex items-center gap-1.5 rounded-[3px] border bg-raise px-1.5 py-0.5 font-mono text-[12px] text-foreground focus-ring hover:bg-accent'
        >
          {checkout}
          <CopyIcon aria-hidden className='size-3' />
        </button>
        <span className='flex items-center gap-1.5 font-mono text-[12px] tabular-nums'>
          <span className='text-diff-added'>+{added}</span>
          <span className='text-diff-deleted'>−{deleted}</span>
          <span className='text-muted-foreground'>
            <Plural value={changedFiles} one='in # file' other='in # files' />
          </span>
        </span>
      </div>
    </header>
  )
}
