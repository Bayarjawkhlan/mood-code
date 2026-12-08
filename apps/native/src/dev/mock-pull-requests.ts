import type {
  Command,
  CommandResult,
  ProtocolError,
  PullRequestDetail,
  PullRequestRepo,
  PullRequestSummary
} from '@mood-code/protocol'

type Answer = { result: CommandResult } | { error: ProtocolError }

const VIEWER = 'you'
const HOUR = 3_600_000

const REPOS: PullRequestRepo[] = [
  { repo: 'acme/mood-code', projectId: 'p-mood', projectName: 'mood-code' },
  { repo: 'acme/ledger-api', projectId: 'p-ledger', projectName: 'ledger-api' },
  { repo: 'acme/weather-app', projectId: 'p-weather', projectName: 'weather-app', environmentName: 'Build box' }
]

const PATCH = `@@ -1,6 +1,9 @@
 import { View } from 'react-native'
-import { Text } from 'react-native'
+import { Txt } from '@/components/text'
+import { useTheme } from '@/theme/use-theme'
 
 export function Empty() {
-  return <Text>Nothing here</Text>
+  const theme = useTheme()
+  return <Txt tone='secondary'>Nothing here yet</Txt>
 }
@@ -40,3 +43,4 @@ export function List() {
   return rows.map(renderRow)
+  // Rows are memoized above.
 }`

function summary(
  repo: string,
  number: number,
  title: string,
  patch: Partial<PullRequestSummary>,
  hoursAgo: number
): PullRequestSummary {
  const at = Date.now() - hoursAgo * HOUR
  return {
    repo,
    number,
    title,
    state: 'open',
    url: `https://github.com/${repo}/pull/${number}`,
    author: VIEWER,
    createdAt: at - 20 * HOUR,
    updatedAt: at,
    headRef: `feat/${number}`,
    baseRef: 'main',
    comments: 0,
    labels: [],
    checks: 'passing',
    review: null,
    ...patch
  }
}

const pulls: PullRequestSummary[] = [
  summary(
    'acme/mood-code',
    212,
    'Add a Pulls tab to the phone app',
    {
      labels: [{ name: 'enhancement', color: 'a2eeef' }],
      checks: 'pending',
      comments: 3
    },
    0.4
  ),
  summary(
    'acme/mood-code',
    209,
    'Fix the terminal key bar on small phones',
    {
      author: 'mira',
      labels: [{ name: 'bug', color: 'd73a4a' }],
      review: 'required'
    },
    5
  ),
  summary(
    'acme/ledger-api',
    87,
    'Paginate the invoices endpoint',
    {
      author: 'jonas',
      checks: 'failing',
      review: 'changesRequested'
    },
    26
  ),
  summary('acme/weather-app', 14, 'Use the new forecast API', { state: 'draft', checks: null }, 50),
  summary('acme/mood-code', 201, 'Ship German translations', { state: 'merged', review: 'approved' }, 80),
  summary('acme/ledger-api', 80, 'Experiment: GraphQL gateway', { state: 'closed', author: 'mira', checks: null }, 200)
]

const activity = new Map<string, PullRequestDetail['activity']>()

function keyOf(repo: string, number: number) {
  return `${repo}#${number}`
}

function detail(pr: PullRequestSummary): PullRequestDetail {
  const key = keyOf(pr.repo, pr.number)
  if (!activity.has(key))
    activity.set(key, [
      { type: 'opened', at: pr.createdAt, author: pr.author },
      {
        type: 'commit',
        at: pr.createdAt + HOUR,
        oid: 'f03ba22210822935c9de2783a630574074c5b764',
        headline: pr.title,
        author: pr.author
      },
      {
        type: 'comment',
        at: pr.createdAt + 2 * HOUR,
        author: 'mira',
        body: 'Looks good. Can we keep the **empty state** short?'
      }
    ])
  return {
    repo: pr.repo,
    number: pr.number,
    title: pr.title,
    state: pr.state,
    url: pr.url,
    author: pr.author,
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    baseRef: pr.baseRef,
    headRef: pr.headRef,
    additions: 128,
    deletions: 14,
    changedFiles: 3,
    body: `## What\n\n${pr.title}.\n\n- Native tabs\n- Filter chips\n\n\`pnpm check\` passes.`,
    labels: pr.labels,
    reviewers: [
      { login: 'mira', state: pr.review === 'approved' ? 'approved' : 'commented' },
      { login: 'acme/core', state: 'requested' }
    ],
    checks: [
      { name: 'js', workflow: 'CI', state: pr.checks === 'failing' ? 'failed' : 'passed', url: null },
      { name: 'rust', workflow: 'CI', state: pr.checks === 'pending' ? 'pending' : 'passed', url: null },
      { name: 'Analyze (rust)', workflow: 'CodeQL', state: 'skipped', url: null }
    ],
    review: pr.review,
    activity: activity.get(key) ?? [],
    files: [
      {
        path: 'apps/native/src/features/empty.tsx',
        previousPath: null,
        status: 'modified',
        additions: 5,
        deletions: 2,
        patch: PATCH
      },
      {
        path: 'apps/native/src/app/(main)/pulls.tsx',
        previousPath: null,
        status: 'added',
        additions: 120,
        deletions: 0,
        patch: '@@ -0,0 +1,3 @@\n+export default function PullsScreen() {\n+  return null\n+}'
      },
      {
        path: 'apps/native/assets/tab.png',
        previousPath: null,
        status: 'added',
        additions: 0,
        deletions: 0,
        patch: null
      }
    ],
    merge: { methods: ['squash', 'merge', 'rebase'], deleteBranch: true, canMerge: true },
    viewer: VIEWER
  }
}

function find(repo: string, number: number) {
  return pulls.find((pr) => pr.repo === repo && pr.number === number)
}

function notFound(repo: string, number: number): Answer {
  return { error: { code: 'notFound', message: `No pull request ${repo}#${number}`, retryable: false } }
}

export function answerPullRequests(
  command: Extract<
    Command,
    { type: 'listPullRequests' | 'listPullRequestRepos' | 'getPullRequest' | 'actOnPullRequest' }
  >
): Answer {
  switch (command.type) {
    case 'listPullRequestRepos':
      return { result: { type: 'listPullRequestRepos', repos: REPOS.filter((repo) => !repo.environmentName) } }
    case 'listPullRequests': {
      const repos = command.projectIds
        ? REPOS.filter((repo) => command.projectIds?.includes(repo.projectId)).map((repo) => repo.repo)
        : REPOS.map((repo) => repo.repo)
      const matches = pulls
        .filter((pr) => repos.includes(pr.repo))
        .filter((pr) => {
          switch (command.state) {
            case 'open':
              return pr.state === 'open' || pr.state === 'draft'
            case 'closed':
              return pr.state === 'closed'
            case 'merged':
              return pr.state === 'merged'
            case 'all':
              return true
          }
        })
        .filter((pr) => command.scope !== 'mine' || pr.author === VIEWER)
        .filter((pr) => command.scope !== 'reviewRequested' || pr.review === 'required')
        .filter((pr) => !command.author || pr.author === command.author)
        .filter((pr) => (command.labels ?? []).every((name) => pr.labels.some((label) => label.name === name)))
        .sort((a, b) => b.updatedAt - a.updatedAt)
      return {
        result: {
          type: 'listPullRequests',
          pullRequests: matches,
          total: matches.length,
          nextCursor: null,
          viewer: VIEWER,
          repos: REPOS
        }
      }
    }
    case 'getPullRequest': {
      const pr = find(command.repo, command.number)
      return pr
        ? { result: { type: 'getPullRequest', pullRequest: detail(pr) } }
        : notFound(command.repo, command.number)
    }
    case 'actOnPullRequest': {
      const pr = find(command.repo, command.number)
      if (!pr) return notFound(command.repo, command.number)
      const now = Date.now()
      const log = activity.get(keyOf(pr.repo, pr.number)) ?? detail(pr).activity
      const { action } = command
      switch (action.type) {
        case 'merge':
          if (pr.state !== 'open')
            return {
              error: { code: 'invalidState', message: 'Only an open pull request can be merged.', retryable: false }
            }
          pr.state = 'merged'
          log.push({ type: 'merged', at: now, author: VIEWER })
          break
        case 'approve':
          pr.review = 'approved'
          log.push({ type: 'review', at: now, author: VIEWER, state: 'approved', body: action.body })
          break
        case 'requestChanges':
          pr.review = 'changesRequested'
          log.push({ type: 'review', at: now, author: VIEWER, state: 'changesRequested', body: action.body })
          break
        case 'comment':
          pr.comments++
          log.push({ type: 'comment', at: now, author: VIEWER, body: action.body })
          break
      }
      pr.updatedAt = now
      activity.set(keyOf(pr.repo, pr.number), log)
      return { result: { type: 'actOnPullRequest' } }
    }
  }
}
