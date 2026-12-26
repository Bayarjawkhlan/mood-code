import { MAX_ISSUES_AT_ONCE } from '@mood-code/protocol'
import type { CommandOf, IssueRef, IssueSourceProblem, Outcome } from '@mood-code/protocol'
import { connectionOf, useConnections } from '@/features/connections/store'
import { useGit } from '@/features/git/store'
import { ghProblem } from '@/features/issues/utils'
import { jobOfIssue, jobOfLinear, projectOfTeam } from '@/features/jobs/issues'
import { useJobs } from '@/features/jobs/store'
import { boardIsFull, ofGithub, ofLinear, putIssues, readIssues } from '@/features/jobs/utils'
import { useSettings } from '@/features/settings/store'
import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { LinearTeam } from '@/lib/ipc'
import { toGithubDetail, toGithubQuery, toGithubRow, toLinearDetail, toLinearQuery, toLinearRow } from './issue-views'
import { jobProject } from './jobs'
import { errorText, failure, ok } from './lookup'
import { localPullRequestRepos } from './pull-requests'

export type IssueCommand = CommandOf<
  'getIssueSources' | 'listIssues' | 'listIssueLabels' | 'getIssue' | 'addJobsFromIssues'
>

const PROBLEMS: Record<IssueSourceProblem, string> = {
  off: 'It is turned off on the computer. Turn it on in Settings.',
  cliMissing: 'The GitHub CLI is not installed on the computer.',
  signedOut: 'The computer is signed out. Sign in there first.',
  failed: 'It did not answer. Try again in a moment.'
}

const refuse = (problem: IssueSourceProblem) => failure('invalidState', PROBLEMS[problem])

// Asking the CLI takes a moment, so what it last said holds until it was a problem.
const githubProblem = async (): Promise<IssueSourceProblem | null> => {
  if (!useSettings.getState().scmProviders.includes('github')) return 'off'
  const { gh, loadGh } = useGit.getState()
  const known = gh && ghProblem(gh) === null ? gh : await loadGh({ force: true })
  const problem = ghProblem(known)
  return problem === 'missing' ? 'cliMissing' : problem
}

const linearProblem = (): IssueSourceProblem | null => {
  const connection = connectionOf(useConnections.getState().statuses, 'linear')
  if (!connection) return 'off'
  return connection.refusedAt === null ? null : 'signedOut'
}

const readTeams = async () => {
  const problem = linearProblem()
  if (problem) return { teams: [], problem }
  try {
    return { teams: await ipc.linearTeams(), problem: null }
  } catch (error) {
    console.error('Could not read the Linear teams', error)
    return { teams: [], problem: 'failed' as const }
  }
}

const getSources = async (): Promise<Outcome> => {
  const [repos, github, linear] = await Promise.all([localPullRequestRepos(), githubProblem(), readTeams()])
  const { teamProjects } = useJobs.getState()
  return ok({
    type: 'getIssueSources',
    sources: {
      repos: repos.map(({ projectId, repo }) => ({ projectId, repo })),
      githubProblem: github,
      teams: linear.teams.map(({ id, key, name }) => ({ id, key, name, projectId: projectOfTeam(teamProjects, id) })),
      linearProblem: linear.problem
    }
  })
}

const githubProject = async (projectId: string): Promise<Project | Outcome> => {
  const project = jobProject(projectId)
  if ('status' in project) return project
  const problem = await githubProblem()
  return problem === null ? project : refuse(problem)
}

const jobs = () => useJobs.getState().jobs

const listGithub = async (projectId: string, { filter, after }: CommandOf<'listIssues'>): Promise<Outcome> => {
  const asked = toGithubQuery(filter, after ?? null)
  if ('problem' in asked) return failure('badRequest', asked.problem)
  const project = await githubProject(projectId)
  if ('status' in project) return project
  const page = await ipc.issuesList(project.path, asked.query)
  return ok({
    type: 'listIssues',
    issues: page.issues.map((issue) =>
      toGithubRow(issue, { projectId, jobId: jobOfIssue(jobs(), issue.url)?.id ?? null })
    ),
    total: page.total,
    nextCursor: page.nextCursor,
    leftOut: 0
  })
}

const noTeam = () => failure('notFound', 'That team is not one of yours in Linear.')

const listLinear = async (teamId: string, { filter, after }: CommandOf<'listIssues'>): Promise<Outcome> => {
  const asked = toLinearQuery(teamId, filter, after ?? null)
  if ('problem' in asked) return failure('badRequest', asked.problem)
  const { teams, problem } = await readTeams()
  if (problem) return refuse(problem)
  if (!teams.some(({ id }) => id === teamId)) return noTeam()
  const page = await ipc.linearIssues(asked.query)
  return ok({
    type: 'listIssues',
    issues: page.issues.map((issue) => toLinearRow(issue, { jobId: jobOfLinear(jobs(), issue)?.id ?? null })),
    total: null,
    nextCursor: page.nextCursor,
    leftOut: page.leftOut
  })
}

const LINEAR_ID = /^[A-Za-z0-9-]{1,64}$/

const isIssueRef = (ref: IssueRef) =>
  ref.type === 'github' ? Number.isSafeInteger(ref.number) && ref.number > 0 : LINEAR_ID.test(ref.id)

const teamOf = (teams: ReadonlyArray<LinearTeam>, issueKey: string) =>
  teams.find(({ key }) => issueKey.startsWith(`${key}-`))

// Only issues of the teams the desktop lists, whatever id a phone names.
const readLinear = async (ids: ReadonlyArray<string>) => {
  const { teams, problem } = await readTeams()
  if (problem) return { issues: [], teams, problem: PROBLEMS[problem] }
  try {
    const issues = await ipc.linearIssuesRead([...ids])
    return { issues: issues.filter((issue) => teamOf(teams, issue.key) !== undefined), teams, problem: null }
  } catch (error) {
    return { issues: [], teams, problem: errorText(error) }
  }
}

const getIssue = async (ref: IssueRef): Promise<Outcome> => {
  if (!isIssueRef(ref)) return failure('badRequest', 'That is no issue.')
  if (ref.type === 'github') {
    const project = await githubProject(ref.projectId)
    if ('status' in project) return project
    const issue = await ipc.issuesView(project.path, ref.number)
    const jobId = jobOfIssue(jobs(), issue.url)?.id ?? null
    return ok({ type: 'getIssue', issue: toGithubDetail(issue, { projectId: ref.projectId, jobId }) })
  }
  const { issues, problem } = await readLinear([ref.id])
  if (problem !== null) return failure('invalidState', problem)
  const [issue] = issues
  if (!issue) return failure('notFound', 'That issue is gone, or its team is not one of yours.')
  return ok({ type: 'getIssue', issue: toLinearDetail(issue, { jobId: jobOfLinear(jobs(), issue)?.id ?? null }) })
}

type GithubRef = Extract<IssueRef, { type: 'github' }>

const readGithub = async (refs: ReadonlyArray<GithubRef>) => {
  const [first] = refs
  if (!first) return { issues: [], problem: null }
  const project = await githubProject(first.projectId)
  if ('status' in project) return { issues: [], problem: project.status === 'error' ? project.error.message : null }
  return readIssues(
    project.path,
    refs.map(({ number }) => number)
  )
}

const addFromIssues = async ({ issues: refs, projectId }: CommandOf<'addJobsFromIssues'>): Promise<Outcome> => {
  if (refs.length === 0) return failure('badRequest', 'Pick an issue first.')
  if (refs.length > MAX_ISSUES_AT_ONCE) {
    return failure('badRequest', `Add at most ${MAX_ISSUES_AT_ONCE} issues at once.`)
  }
  if (!refs.every(isIssueRef)) return failure('badRequest', 'That is no issue.')
  const target = jobProject(projectId)
  if ('status' in target) return target
  const github = refs.filter((ref) => ref.type === 'github')
  const linearIds = [...new Set(refs.flatMap((ref) => (ref.type === 'linear' ? [ref.id] : [])))]
  if (new Set(github.map((ref) => ref.projectId)).size > 1) {
    return failure('badRequest', 'Add the issues of one repository at a time.')
  }
  const [fromGithub, fromLinear] = await Promise.all([
    readGithub(github.filter((ref, index) => github.findIndex(({ number }) => number === ref.number) === index)),
    linearIds.length === 0 ? { issues: [], teams: [], problem: null } : readLinear(linearIds)
  ])
  const found = [...fromGithub.issues.map(ofGithub), ...fromLinear.issues.map(ofLinear)]
  const added = putIssues(found, target.id)
  if (added === null) return failure('invalidState', boardIsFull())
  for (const issue of fromLinear.issues) {
    const team = teamOf(fromLinear.teams, issue.key)
    if (team) useJobs.getState().setTeamProject(team.id, target.id)
  }
  const numbers = new Set(fromGithub.issues.map(({ number }) => number))
  const ids = new Set(fromLinear.issues.map(({ id }) => id))
  return ok({
    type: 'addJobsFromIssues',
    jobIds: added.map((job) => job.id),
    already: found.length - added.length,
    failed: refs.filter((ref) => (ref.type === 'github' ? !numbers.has(ref.number) : !ids.has(ref.id))),
    problem: fromGithub.problem ?? fromLinear.problem
  })
}

const run = async (command: IssueCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'getIssueSources':
      return getSources()
    case 'listIssues':
      return command.source.type === 'github'
        ? listGithub(command.source.projectId, command)
        : listLinear(command.source.teamId, command)
    case 'listIssueLabels': {
      const project = await githubProject(command.projectId)
      if ('status' in project) return project
      const labels = await ipc.issuesLabels(project.path)
      return ok({ type: 'listIssueLabels', labels: labels.map(({ name, color }) => ({ name, color })) })
    }
    case 'getIssue':
      return getIssue(command.issue)
    case 'addJobsFromIssues':
      return addFromIssues(command)
  }
}

export const handleIssueCommand = async (command: IssueCommand): Promise<Outcome> => {
  try {
    return await run(command)
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}
