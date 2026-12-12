import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { useGit } from '@/features/git/store'
import { GhSetup } from '@/features/issues/components/gh-setup'
import { ghProblem } from '@/features/issues/utils'
import { PrDetailView } from '@/features/pull-requests/components/pr-detail'
import { PrListView } from '@/features/pull-requests/components/pr-list'
import { usePullRequests } from '@/features/pull-requests/store'
import type { ProjectRepo } from '@/features/pull-requests/types'
import { projectRepos } from '@/features/pull-requests/utils'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import type { GhStatus } from '@/lib/ipc'
import { SettingsIcon } from 'lucide-react'

export const Route = createFileRoute('/pull-requests')({ component: Page })

type RepoLoad = { key: string; repos: Array<ProjectRepo> }

function Page() {
  const { t } = useLingui()
  const detail = usePullRequests((state) => state.detail)
  const showDetail = usePullRequests((state) => state.showDetail)
  const projects = useWorkspace((state) => state.projects)
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const loadGh = useGit((state) => state.loadGh)

  const [gh, setGh] = useState<GhStatus | null>(null)
  const [repoLoad, setRepoLoad] = useState<RepoLoad | null>(null)

  // Changes only when a project is added, removed or moved, not on every project edit.
  const projectsKey = localProjects(projects)
    .map((project) => `${project.id}:${project.path}`)
    .join('|')

  useEffect(() => {
    if (!isGithubOn) return
    let isCurrent = true
    void loadGh({ force: true }).then((status) => {
      if (isCurrent) setGh(status)
    })
    return () => {
      isCurrent = false
    }
  }, [loadGh, isGithubOn])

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

  const handleOpenSettings = () => useSettingsDialog.getState().open('sourceControl')

  if (!isGithubOn) {
    return (
      <Empty className='h-full'>
        <EmptyHeader>
          <EmptyTitle>
            <Trans>GitHub is off</Trans>
          </EmptyTitle>
          <EmptyDescription>
            <Trans>Turn on GitHub in Settings → Source control to see the pull requests of your projects.</Trans>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size='sm' variant='outline' onClick={handleOpenSettings}>
            <SettingsIcon />
            <Trans>Source control settings</Trans>
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  const problem = gh === null ? null : ghProblem(gh)
  const repos = repoLoad?.key === projectsKey ? repoLoad.repos : null
  const detailRoot = detail
    ? (repos?.find((known) => known.repo.toLowerCase() === detail.repo.toLowerCase())?.root ?? null)
    : null
  return (
    <div className='flex h-full min-w-0 flex-col bg-background'>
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
        <div className='flex min-h-0 flex-1'>
          <PrListView repos={repos} selected={detail} onOpen={showDetail} />
          {detail ? <PrDetailView key={`${detail.repo}#${detail.number}`} pr={detail} root={detailRoot} /> : null}
        </div>
      )}
    </div>
  )
}
