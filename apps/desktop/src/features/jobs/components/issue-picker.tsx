import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { connectionOf, useConnections } from '@/features/connections/store'
import { openServices } from '@/features/connections/utils'
import { GithubIssues } from '@/features/issues/components/github-issues'
import { IssuesNotice } from '@/features/issues/components/issues-notice'
import { LinearIssues } from '@/features/issues/components/linear-issues'
import type { Picking } from '@/features/issues/use-picking'
import { usePicking } from '@/features/issues/use-picking'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { LinearTeam } from '@/lib/ipc'
import { ChevronDownIcon } from 'lucide-react'
import { useJobDialogs } from '../dialogs'
import { firstTeam, projectOfTeam } from '../issues'
import { useJobs } from '../store'
import { addGithubIssues, defaultProjectId, jobProjects, makeJobsOfLinear } from '../utils'
import { ProjectSelect } from './project-select'
import { TeamSelect } from './team-select'

type IssueTab = 'github' | 'linear'

const isIssueTab = (value: string): value is IssueTab => value === 'github' || value === 'linear'

export const IssuePicker = () => {
  const isOpen = useJobDialogs((state) => state.isAddingFromIssues)
  const setOpen = useJobDialogs((state) => state.setAddingFromIssues)
  return isOpen ? <PickerDialog onClose={() => setOpen(false)} /> : null
}

const PickerDialog = ({ onClose }: { onClose: () => void }) => {
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const hasLinear = useConnections((state) => connectionOf(state.statuses, 'linear') !== null)

  const [tab, setTab] = useState<IssueTab>(!isGithubOn && hasLinear ? 'linear' : 'github')
  // A tab that was open keeps what was picked in it.
  const [opened, setOpened] = useState<ReadonlyArray<IssueTab>>([tab])

  const projects = useWorkspace((state) => state.projects)
  const teamProjects = useJobs((state) => state.teamProjects)
  const projectOf = (teamId: string) => {
    const projectId = projectOfTeam(teamProjects, teamId)
    return jobProjects(projects).find((project) => project.id === projectId) ?? null
  }

  const github = usePicking(
    (root, numbers) => addGithubIssues(root, numbers, projects.find((project) => project.path === root)?.id ?? null),
    () => (linear.picks.length === 0 ? onClose() : setTab('linear'))
  )
  const linear = usePicking(
    async (teamId, ids) => {
      const project = projectOf(teamId)
      return project === null ? ids : makeJobsOfLinear(ids, project.id)
    },
    () => (github.picks.length === 0 ? onClose() : setTab('github'))
  )
  // Of both lists: one that is added must not find new picks in the other when it asks whether to close.
  const isLocked = github.isAdding || linear.isAdding

  const handleTab = (value: string) => {
    if (!isIssueTab(value)) return
    setTab(value)
    if (!opened.includes(value)) setOpened([...opened, value])
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='flex h-[90vh] w-[90vw] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none'>
        <Tabs value={tab} onValueChange={handleTab} className='min-h-0 flex-1 gap-0'>
          <div className='flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 pr-12'>
            <DialogTitle className='truncate text-sm font-semibold'>
              <Trans>Add jobs from issues</Trans>
            </DialogTitle>
            <DialogDescription className='sr-only'>
              <Trans>Pick issues of GitHub or Linear. They become jobs in Pending.</Trans>
            </DialogDescription>
            <TabsList variant='line'>
              <TabsTrigger value='github'>GitHub</TabsTrigger>
              <TabsTrigger value='linear'>Linear</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent
            value='github'
            forceMount={opened.includes('github') || undefined}
            className='flex min-h-0 flex-col data-[state=inactive]:hidden'
          >
            <GithubTab picking={github} isLocked={isLocked} onClose={onClose} />
          </TabsContent>
          <TabsContent
            value='linear'
            forceMount={opened.includes('linear') || undefined}
            className='flex min-h-0 flex-col data-[state=inactive]:hidden'
          >
            <LinearTab picking={linear} isLocked={isLocked} projectOf={projectOf} onClose={onClose} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

const Loading = () => (
  <div className='flex flex-1 items-center justify-center'>
    <Spinner />
  </div>
)

const useJobProject = (projectId: ProjectId | null) =>
  useWorkspace((state) => jobProjects(state.projects).find((project) => project.id === projectId) ?? null)

type ProjectButtonProps = { project: Project | null; onChange: (projectId: ProjectId) => void }

const ProjectButton = ({ project, onChange }: ProjectButtonProps) => {
  const { t } = useLingui()
  return (
    <ProjectSelect
      value={project?.id ?? null}
      onChange={onChange}
      trigger={
        <Button
          size='sm'
          variant='outline'
          aria-label={project ? t`Project: ${project.name}` : t`Pick a project`}
          className='max-w-60'
        >
          {project ? <ProjectAvatar project={project} size='sm' /> : null}
          <span className='truncate'>{project?.name ?? t`Pick a project`}</span>
          <ChevronDownIcon data-icon='inline-end' />
        </Button>
      }
    />
  )
}

type RepoLookup = { root: string; repo: string | null; problem: string | null }

type TabProps = { picking: Picking; isLocked: boolean; onClose: () => void }

const GithubTab = ({ picking, isLocked, onClose }: TabProps) => {
  const { t } = useLingui()
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))

  const [projectId, setProjectId] = useState(defaultProjectId)
  const [lookup, setLookup] = useState<RepoLookup | null>(null)
  const project = useJobProject(projectId)
  const root = project?.path ?? null

  useEffect(() => {
    if (root === null || !isGithubOn) return
    let isCurrent = true
    void ipc
      .issuesRepo(root)
      .then((repo) => ({ root, repo, problem: null }))
      .catch((error: unknown) => ({ root, repo: null, problem: String(error) }))
      .then((next) => {
        if (isCurrent) setLookup(next)
      })
    return () => {
      isCurrent = false
    }
  }, [root, isGithubOn])

  const handleOpenSettings = () => {
    onClose()
    useSettingsPage.getState().open('sourceControl')
  }

  if (!isGithubOn) {
    return (
      <IssuesNotice
        title={t`GitHub is switched off`}
        description={t`Switch it on under Settings → Source control to read its issues.`}
      >
        <Button size='sm' variant='outline' onClick={handleOpenSettings}>
          <Trans>Source control settings</Trans>
        </Button>
      </IssuesNotice>
    )
  }

  const found = lookup?.root === root ? lookup : null
  const name = project?.name ?? ''
  return (
    <>
      <div className='flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 text-[13px] text-muted-foreground'>
        <Trans>Project</Trans>
        <ProjectButton project={project} onChange={setProjectId} />
        {found?.repo ? <span className='truncate font-mono text-xs'>{found.repo}</span> : null}
      </div>
      {project === null ? (
        <IssuesNotice title={t`Pick the project whose issues you want`} />
      ) : found === null ? (
        <Loading />
      ) : found.problem !== null ? (
        <IssuesNotice title={t`Could not open the issues`} description={found.problem} />
      ) : found.repo === null ? (
        <IssuesNotice title={t`“${name}” has no GitHub remote`} />
      ) : (
        <GithubIssues
          key={found.root}
          root={found.root}
          project={project}
          picking={picking}
          isLocked={isLocked}
          onClose={onClose}
        />
      )}
    </>
  )
}

type Teams = { teams: ReadonlyArray<LinearTeam> } | { problem: string }

type LinearTabProps = TabProps & { projectOf: (teamId: string) => Project | null }

const LinearTab = ({ picking, isLocked, projectOf, onClose }: LinearTabProps) => {
  const { t } = useLingui()
  const statuses = useConnections((state) => state.statuses)
  const setTeamProject = useJobs((state) => state.setTeamProject)

  const [found, setFound] = useState<Teams | null>(null)
  const [reads, setReads] = useState(0)
  const [teamId, setTeamId] = useState<string | null>(null)

  const status = connectionOf(statuses, 'linear')
  const canAsk = status !== null && status.refusedAt === null

  useEffect(() => {
    if (!canAsk) return
    let isCurrent = true
    void ipc
      .linearTeams()
      .then((teams): Teams => ({ teams }))
      .catch((error: unknown): Teams => ({ problem: String(error) }))
      .then((next) => {
        if (!isCurrent) return
        setFound(next)
        if (!('teams' in next)) return
        const first = firstTeam(next.teams, useJobs.getState().teamProjects, defaultProjectId())
        setTeamId((current) => current ?? first?.id ?? null)
      })
    return () => {
      isCurrent = false
    }
  }, [canAsk, reads])

  const teams = found !== null && 'teams' in found ? found.teams : []
  const team = teams.find(({ id }) => id === teamId) ?? teams[0] ?? null

  const handleOpenServices = () => {
    onClose()
    openServices()
  }

  const handleRetry = () => {
    setFound(null)
    setReads((count) => count + 1)
  }

  if (statuses === null) return <Loading />
  if (!canAsk) {
    return (
      <IssuesNotice
        title={status === null ? t`Linear is not connected` : t`Linear does not accept the key any more`}
        description={t`Its key is kept under Settings → Services.`}
      >
        <Button size='sm' onClick={handleOpenServices}>
          {status === null ? <Trans>Connect Linear…</Trans> : <Trans>Replace key…</Trans>}
        </Button>
      </IssuesNotice>
    )
  }
  if (found === null) return <Loading />
  if ('problem' in found) {
    return (
      <IssuesNotice title={t`Could not read the teams`} description={found.problem}>
        <Button size='sm' variant='outline' onClick={handleRetry}>
          <Trans>Try again</Trans>
        </Button>
      </IssuesNotice>
    )
  }
  if (team === null) {
    return (
      <IssuesNotice
        title={t`This key sees no team`}
        description={t`Give it a team in Linear, or connect with another key.`}
      />
    )
  }

  const { id } = team
  const project = projectOf(id)
  const asked = teams.find((other) => picking.picks.some(({ place }) => place === other.id) && !projectOf(other.id))
  const askedName = asked?.name ?? ''
  return (
    <>
      <div className='flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 text-[13px] text-muted-foreground'>
        <Trans>Team</Trans>
        <TeamSelect teams={teams} value={team} onChange={setTeamId} />
        {project === null ? null : (
          <>
            <Trans>Project</Trans>
            <ProjectButton project={project} onChange={(projectId) => setTeamProject(id, projectId)} />
          </>
        )}
      </div>
      <LinearIssues
        key={id}
        teamId={id}
        projectId={project?.id ?? null}
        picking={picking}
        isLocked={isLocked}
        question={
          asked ? (
            <div className='flex flex-wrap items-center gap-2 text-[13px] text-foreground'>
              <Trans>Which project does {askedName} belong to?</Trans>
              <ProjectButton project={null} onChange={(projectId) => setTeamProject(asked.id, projectId)} />
            </div>
          ) : undefined
        }
      />
    </>
  )
}
