import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useGit } from '@/features/git/store'
import { GhSetup } from '@/features/issues/components/gh-setup'
import { ghProblem } from '@/features/issues/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import type { GhStatus } from '@/lib/ipc'
import { ChevronRightIcon } from 'lucide-react'
import { usePullRequests } from '../store'
import type { ProjectRepo } from '../types'
import { projectRepos, repoName } from '../utils'
import { PrDetailView } from './pr-detail'
import { PrListView } from './pr-list'

export const PullRequestsDialog = () => {
  const isOpen = usePullRequests((state) => state.isOpen)

  if (!isOpen) return null
  return <OpenDialog />
}

type RepoLoad = { key: string; repos: Array<ProjectRepo> }

const OpenDialog = () => {
  const { t } = useLingui()
  const detail = usePullRequests((state) => state.detail)
  const close = usePullRequests((state) => state.close)
  const showDetail = usePullRequests((state) => state.showDetail)
  const projects = useWorkspace((state) => state.projects)
  const loadGh = useGit((state) => state.loadGh)

  const [gh, setGh] = useState<GhStatus | null>(null)
  const [repoLoad, setRepoLoad] = useState<RepoLoad | null>(null)

  // Changes only when a project is added, removed or moved, not on every project edit.
  const projectsKey = localProjects(projects)
    .map((project) => `${project.id}:${project.path}`)
    .join('|')

  useEffect(() => {
    let isCurrent = true
    void loadGh({ force: true }).then((status) => {
      if (isCurrent) setGh(status)
    })
    return () => {
      isCurrent = false
    }
  }, [loadGh])

  useEffect(() => {
    let isCurrent = true
    void projectRepos(localProjects(useWorkspace.getState().projects)).then((repos) => {
      if (isCurrent) setRepoLoad({ key: projectsKey, repos })
    })
    return () => {
      isCurrent = false
    }
  }, [projectsKey])

  const handleRetry = () => {
    setGh(null)
    void loadGh({ force: true }).then(setGh)
  }

  const handleOpenSettings = () => {
    close()
    useSettingsDialog.getState().open('sourceControl')
  }

  const problem = gh === null ? null : ghProblem(gh)
  const repos = repoLoad?.key === projectsKey ? repoLoad.repos : null
  const detailRoot = detail
    ? (repos?.find((known) => known.repo.toLowerCase() === detail.repo.toLowerCase())?.root ?? null)
    : null
  const detailName = detail ? repoName(detail.repo) : ''
  const detailNumber = detail?.number ?? 0
  return (
    <Dialog open onOpenChange={(open) => (open ? null : close())}>
      <DialogContent className='flex h-[90vh] w-[90vw] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none'>
        <div className='flex shrink-0 items-center gap-1.5 border-b px-4 py-3 pr-12 text-sm'>
          {detail ? (
            <>
              <button
                type='button'
                onClick={() => showDetail(null)}
                className='rounded font-semibold text-muted-foreground focus-ring hover:text-foreground'
              >
                {t`Pull requests`}
              </button>
              <ChevronRightIcon aria-hidden className='size-3.5 text-muted-foreground' />
              <DialogTitle className='truncate text-sm font-semibold'>{`${detailName} #${detailNumber}`}</DialogTitle>
            </>
          ) : (
            <DialogTitle className='truncate text-sm font-semibold'>{t`Pull requests`}</DialogTitle>
          )}
          <DialogDescription className='sr-only'>{t`GitHub pull requests of your projects`}</DialogDescription>
        </div>
        {gh === null ? (
          <div className='flex flex-1 items-center justify-center'>
            <Spinner />
          </div>
        ) : problem ? (
          <GhSetup
            problem={problem}
            description={t`Pull requests are read through the GitHub CLI. Run this in a terminal, then retry:`}
            onRetry={handleRetry}
            onOpenSettings={handleOpenSettings}
          />
        ) : (
          <>
            <PrListView repos={repos} isActive={detail === null} onOpen={showDetail} />
            {detail ? <PrDetailView key={`${detail.repo}#${detail.number}`} pr={detail} root={detailRoot} /> : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
