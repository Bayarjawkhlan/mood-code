import type {
  Outcome,
  PullRequestAction,
  PullRequestRepo,
  PullRequestScope,
  PullRequestStateFilter
} from '@mood-code/protocol'
import { remoteKey } from '@/features/environments/mirror'
import { useEnvironments } from '@/features/environments/store'
import { relayToEnvironment } from '@/features/environments/utils'
import { leavesOutCredits } from '@/features/git/utils'
import { errorText, projectRepos } from '@/features/pull-requests/utils'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { isLocal } from './desktop'
import { STATES, VIEWS, searchText, toDetail, toPrAction, toSummary } from './pull-request-views'

const ok = (result: Extract<Outcome, { status: 'ok' }>['result']): Outcome => ({ status: 'ok', result })

const refuse = (code: 'badRequest' | 'invalidState' | 'notFound', message: string): Outcome => ({
  status: 'error',
  error: { code, message, retryable: false }
})

const isGithubOn = () => useSettings.getState().scmProviders.includes('github')

const githubOff = () =>
  refuse('invalidState', 'GitHub is turned off on the computer. Turn it on in Settings → Source control.')

export const localPullRequestRepos = async (): Promise<Array<PullRequestRepo>> => {
  if (!isGithubOn()) return []
  const projects = useWorkspace.getState().projects.filter((project) => isLocal(project) && project.archived !== true)
  const found = await projectRepos(projects)
  return found.map(({ repo, projectId }) => ({
    repo,
    projectId,
    projectName: projects.find((project) => project.id === projectId)?.name ?? repo
  }))
}

const environmentRepos = async (environmentId: string): Promise<Array<PullRequestRepo>> => {
  const outcome = await relayToEnvironment(environmentId, { type: 'listPullRequestRepos' })
  if (outcome.status !== 'ok' || outcome.result.type !== 'listPullRequestRepos') return []
  const name = useEnvironments.getState().environments.find((environment) => environment.id === environmentId)?.name
  return outcome.result.repos.map((repo) => ({
    repo: repo.repo,
    projectId: remoteKey(environmentId, repo.projectId),
    projectName: repo.projectName,
    environmentName: name ?? environmentId
  }))
}

// A repository two projects share belongs to the first, this computer's before an environment's.
const allRepos = async () => {
  const environmentIds = [
    ...new Set(
      useWorkspace
        .getState()
        .projects.flatMap((project) => (project.environmentId === undefined ? [] : [project.environmentId]))
    )
  ]
  const lists = await Promise.all([localPullRequestRepos(), ...environmentIds.map(environmentRepos)])
  const repos: Array<PullRequestRepo> = []
  for (const repo of lists.flat()) {
    if (!repos.some((known) => known.repo.toLowerCase() === repo.repo.toLowerCase())) repos.push(repo)
  }
  return repos
}

const knownRepo = async (repo: string) =>
  (await allRepos()).some((known) => known.repo.toLowerCase() === repo.toLowerCase())

type ListCommand = {
  state: PullRequestStateFilter
  scope: PullRequestScope
  labels?: Array<string>
  author?: string
  projectIds?: Array<string>
  after?: string
}

export const listPullRequests = async (command: ListCommand): Promise<Outcome> => {
  if (!isGithubOn()) return githubOff()
  const search = searchText(command.labels ?? [], command.author ?? null)
  if (search === null) return refuse('badRequest', 'That label or author cannot be searched for.')
  const repos = await allRepos()
  const picked = command.projectIds ? repos.filter((repo) => command.projectIds?.includes(repo.projectId)) : repos
  if (picked.length === 0) {
    return ok({ type: 'listPullRequests', pullRequests: [], total: 0, nextCursor: null, viewer: '', repos })
  }
  try {
    const page = await ipc.prList({
      repos: picked.map((repo) => repo.repo),
      search,
      sort: 'updated',
      view: VIEWS[command.scope],
      state: STATES[command.state],
      after: command.after ?? null
    })
    return ok({
      type: 'listPullRequests',
      pullRequests: page.pullRequests.map(toSummary),
      total: page.total,
      nextCursor: page.nextCursor,
      viewer: page.viewer,
      repos
    })
  } catch (error) {
    return refuse('invalidState', errorText(error))
  }
}

export const getPullRequest = async (repo: string, number: number): Promise<Outcome> => {
  if (!isGithubOn()) return githubOff()
  if (!(await knownRepo(repo))) return refuse('notFound', `No project pushes to ${repo}.`)
  try {
    const detail = await ipc.prView(repo, number)
    const files = await ipc
      .prFiles(repo, number, detail.baseOid, detail.headOid)
      .then((listed) => listed.files)
      .catch(() => null)
    return ok({ type: 'getPullRequest', pullRequest: toDetail(detail, files) })
  } catch (error) {
    return refuse('invalidState', errorText(error))
  }
}

export const actOnPullRequest = async (repo: string, number: number, action: PullRequestAction): Promise<Outcome> => {
  if (!isGithubOn()) return githubOff()
  if (!(await knownRepo(repo))) return refuse('notFound', `No project pushes to ${repo}.`)
  try {
    await ipc.prAction(repo, number, toPrAction(action, leavesOutCredits()), null)
    return ok({ type: 'actOnPullRequest' })
  } catch (error) {
    return refuse('invalidState', errorText(error))
  }
}
