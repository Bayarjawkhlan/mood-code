import type {
  ApprovalView,
  ChatItemView,
  ProjectView,
  PromptActions,
  QueuedPromptView,
  SubThreadView,
  ThreadSummary
} from '@mood-code/protocol'

import { LINKS_TURN, LOST_TURN, RELEASE_TURN, turnTotals } from '@/dev/mock-changes'
import { threadActionsOf } from '@/dev/mock-composer'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const MOCK_MACHINE = 'Studio MacBook Pro'

export const MOCK_PROJECTS: ProjectView[] = [
  {
    id: 'p-mood',
    name: 'mood-code',
    path: '/Users/me/Documents/projects/mood-code',
    shortName: 'MC',
    color: 'blue',
    pinned: true,
    archived: false,
    pictureId: 'pic-mood'
  },
  {
    id: 'p-ledger',
    name: 'ledger-api',
    path: '/Users/me/Documents/projects/ledger-api',
    shortName: 'LA',
    color: 'green',
    pinned: false,
    archived: false
  },
  {
    id: 'p-weather',
    name: 'weather-app',
    path: '/Users/me/Documents/projects/weather-app',
    shortName: 'WA',
    color: 'sky',
    pinned: false,
    archived: false,
    icon: 'globe'
  },
  {
    id: 'p-notes',
    name: 'notes-sync',
    path: '/Users/me/Documents/projects/notes-sync',
    shortName: 'NS',
    color: 'violet',
    pinned: false,
    archived: false
  },
  {
    id: 'p-portfolio',
    name: 'portfolio',
    path: '/Users/me/Documents/projects/portfolio',
    shortName: 'PF',
    color: 'pink',
    pinned: false,
    archived: false
  },
  {
    id: 'p-invoice',
    name: 'invoice-approval-service-team',
    path: '/Users/me/Documents/projects/invoice-approval-service-team',
    shortName: 'IA',
    color: 'orange',
    pinned: false,
    archived: false
  },
  {
    id: 'p-cli',
    name: 'cli-tools',
    path: '/Users/me/Documents/projects/cli-tools',
    shortName: 'CT',
    color: 'slate',
    pinned: false,
    archived: false,
    icon: 'terminal'
  },
  {
    id: 'p-old',
    name: 'old-website',
    path: '/Users/me/Documents/projects/old-website',
    shortName: 'OW',
    color: 'yellow',
    pinned: false,
    archived: false,
    hidden: true
  },
  {
    id: 'p-gateway',
    name: 'gateway',
    path: '/home/me/services/gateway',
    shortName: 'GA',
    color: 'teal',
    pinned: false,
    archived: false,
    environmentName: 'Linux box'
  }
]

type ThreadSeed = Partial<ThreadSummary> & Pick<ThreadSummary, 'id' | 'title'>

function thread(seed: ThreadSeed, now: number): ThreadSummary {
  return {
    projectId: 'p-mood',
    agent: 'claude',
    status: 'idle',
    turnStartedAt: null,
    lastActivityAt: now - HOUR,
    unread: false,
    pinned: false,
    snoozedUntil: null,
    settledAt: null,
    pendingApprovals: 0,
    queued: 0,
    subThreadsRunning: 0,
    limit: null,
    preview: '',
    actions: threadActionsOf(seed.agent ?? 'claude', false),
    ...seed
  }
}

const SETTLED_TITLES: [string, string][] = [
  ['Desktop App UI Overhaul', 'p-mood'],
  ['RAM Use of Two App Windows', 'p-mood'],
  ['Rust Editor with Harness Orchestration', 'p-cli'],
  ['Pitch Deck Outline', 'p-portfolio'],
  ['Fix pnpm Build Missing Global Binary', 'p-cli'],
  ['Weather API Rewrite in Go', 'p-weather'],
  ['Update Portfolio Link to example.dev', 'p-portfolio'],
  ['Voice Agent Phone Number Setup', 'p-notes'],
  ['Spreadsheet Import Flow', 'p-ledger'],
  ['Invoice Approval Webhooks', 'p-invoice'],
  ['Ledger Rounding Bug on Refunds', 'p-ledger'],
  ['Notes Sync Conflict Resolution', 'p-notes'],
  ['Theme Picker Preview', 'p-mood'],
  ['Terminal History Search', 'p-mood'],
  ['CLI Flags Cleanup', 'p-cli'],
  ['Hourly Forecast Chart', 'p-weather'],
  ['Portfolio Case Study Layout', 'p-portfolio'],
  ['Approval Reminder Emails', 'p-invoice'],
  ['Git Tab Stage Hunks', 'p-mood'],
  ['Offline Notes Queue', 'p-notes'],
  ['Currency Formatting per Locale', 'p-ledger'],
  ['Release Workflow for Tauri', 'p-mood'],
  ['Shell Completion Script', 'p-cli'],
  ['Radar Map Tiles Cache', 'p-weather']
]

export function mockThreads(now: number): ThreadSummary[] {
  return [
    thread(
      {
        id: 't-links',
        title: 'Open Links in Default Browser',
        lastActivityAt: now - 19 * MINUTE,
        preview: 'Links in chat now open in the default browser instead of a new window.'
      },
      now
    ),
    thread(
      {
        id: 't-layout',
        title:
          'Desktop Workspace Layout Overhaul, Desktop Workspace Layout Overhaul, Desktop Workspace Layout Overhaul',
        status: 'running',
        turnStartedAt: now - 42_000,
        lastActivityAt: now - 10_000,
        subThreadsRunning: 2,
        queued: 3,
        turnSubThreads: { running: 2, started: 5 },
        preview: 'Moving the panel layout state into one store…'
      },
      now
    ),
    thread(
      {
        id: 't-signing',
        title: 'Rotate the Updater Signing Key',
        agent: 'codex',
        status: 'waitingApproval',
        pendingApprovals: 1,
        lastActivityAt: now - 3 * MINUTE,
        unread: true,
        preview: 'Wants to run: pnpm tauri signer generate',
        worktree: { branch: 'mood/rotate-key', base: 'mood/release', state: 'here', intoParent: true, unmergedFiles: 4 }
      },
      now
    ),
    thread(
      {
        id: 't-branch',
        title: 'Working Branch Not Showing Updates',
        pinned: true,
        lastActivityAt: now - 2 * DAY,
        pullRequest: { repo: 'Bayarjawkhlan/mood-code', number: 3, state: 'merged' },
        preview: 'The branch label now follows HEAD after a checkout.',
        worktree: { branch: 'mood/working-branch-not-showing-updates', base: 'main', state: 'here' }
      },
      now
    ),
    thread(
      {
        id: 't-limit',
        title: 'Ledger Export to CSV',
        projectId: 'p-ledger',
        limit: { resetsAt: now + 2 * HOUR + 14 * MINUTE },
        lastActivityAt: now - 52 * MINUTE,
        preview: 'Stopped at the usage limit.',
        worktree: { branch: 'mood/ledger-export', base: 'main', state: 'here' }
      },
      now
    ),
    thread(
      {
        id: 't-snoozed',
        title: 'Portfolio Copy Pass',
        projectId: 'p-portfolio',
        agent: 'codex',
        status: 'snoozed',
        snoozedUntil: now + 16 * HOUR,
        lastActivityAt: now - 5 * HOUR,
        preview: 'Tightened the About page; the case studies are next.',
        worktree: { branch: 'mood/portfolio-copy-pass', base: 'main', state: 'removed' }
      },
      now
    ),
    ...SETTLED_TITLES.map(([title, projectId], index) =>
      thread(
        {
          id: `t-settled-${index}`,
          title,
          projectId,
          agent: index % 3 === 2 ? 'codex' : 'claude',
          status: 'settled',
          settledAt: now - (index < 1 ? 17 * HOUR : (index + 1) * DAY),
          lastActivityAt: now - (index < 1 ? 17 * HOUR : (index + 1) * DAY),
          preview: 'Done.'
        },
        now
      )
    )
  ]
}

export const MOCK_QUEUES: Record<string, QueuedPromptView[]> = {
  't-layout': [
    { id: 'q-1', text: 'Then move the terminal panel sizes into the same store.', imageCount: 0 },
    { id: 'q-2', text: 'Compare it with this screenshot, the sidebar should keep its width.', imageCount: 1 },
    {
      id: 'q-3',
      text: 'When everything passes, write a short summary of what changed for the pull request, with the migration as its own section and the two settings that moved.',
      imageCount: 0
    }
  ]
}

export const ALL_ACTIONS: PromptActions = { rewind: true, restoreFiles: true, fork: true }

export const MOCK_APPROVALS: Record<string, ApprovalView[]> = {
  't-signing': [
    {
      requestId: 'req-signing-1',
      kind: 'command',
      tool: 'Bash',
      detail: 'pnpm tauri signer generate -w ~/.tauri/mood-code.key --ci'
    }
  ]
}

const LAYOUT_DONE: [string, string][] = [
  ['sub-layout-2', 'Find every panel size read'],
  ['sub-layout-3', 'List the stores that save layout'],
  ['sub-layout-4', 'Check the per-project settings shape']
]

export const MOCK_SUBTHREADS: Record<string, SubThreadView[]> = {
  't-links': [
    {
      id: 'sub-links-1',
      kind: 'subagent',
      title: 'Find every place that opens a URL',
      description: 'Search the frontend and Rust for window.open, opener and shell calls.',
      status: 'done',
      createdAt: Date.now() - 30 * MINUTE,
      endedAt: Date.now() - 28 * MINUTE
    }
  ],
  't-layout': [
    {
      id: 'sub-layout-1',
      kind: 'subagent',
      title: 'Audit panel sizes in state.json',
      description: 'Read the saved layout and list fields the new store must migrate.',
      status: 'running',
      createdAt: Date.now() - 30_000,
      endedAt: null
    },
    {
      id: 'sub-layout-5',
      kind: 'subagent',
      title: 'Trace where panels mount',
      description: 'Find the components that read panel sizes before the store hydrates.',
      status: 'running',
      createdAt: Date.now() - 34_000,
      endedAt: null
    },
    ...LAYOUT_DONE.map(([id, title], index) => ({
      id,
      kind: 'subagent' as const,
      title,
      description: title,
      status: 'done' as const,
      createdAt: Date.now() - 38_000,
      endedAt: Date.now() - 20_000 + index * 4000
    }))
  ]
}

const RELEASE_PLAN = `Here is the plan for automated releases:

\`\`\`
- .github/workflows/release.yml:
  - Runs when a v* tag is pushed. Uses tauri-action.
  - Builds macOS arm64 + x64, Windows x64 and Linux.
  - Signs updates with TAURI_SIGNING_PRIVATE_KEY.
  - Uploads to a GitHub Release and writes latest.json.
  - macOS code signing and notarization stay manual for now.
  - Release notes come from the commits since the last tag.
- Document the release steps in docs/:
  - the one-time key setup
  - the secrets to add
  - how to cut a release
Done when the workflow file is valid, the docs are in, and a dry run passes.
\`\`\`

The two steps that need you are generating the signing key and adding it to GitHub secrets. After that, releasing is \`pnpm release 0.2.0\` and \`git push --tags\`, and installed apps update themselves.

**Corrected prompt:** Is this task ready for version updates?

**English tip:** Use the plural "version **updates**" because the app gets many over time. If you mean the feature itself, "auto-update" is the usual term.`

const LINKS_DONE = `Done. Links in the chat now open in the **default browser**:

1. \`openUrl\` in \`src/lib/ipc.ts\` calls the opener plugin instead of \`window.open\`.
2. The Markdown renderer intercepts clicks on \`a\` elements and routes them through it.
3. \`file://\` links still open in the editor.

\`\`\`ts
export function openUrl(url: string) {
  if (url.startsWith('file://')) return openInEditor(url)
  return invoke('plugin:opener|open_url', { url })
}
\`\`\`

I ran \`pnpm check-types\` and \`pnpm build\`; both pass. See the [opener docs](https://v2.tauri.app/plugin/opener/) for the allow list.`

function history(prefix: string, turns: number): ChatItemView[] {
  const items: ChatItemView[] = []
  for (let turn = 0; turn < turns; turn++) {
    items.push({
      kind: 'user',
      id: `${prefix}-u${turn}`,
      text: `Older question ${turn + 1}: check step ${turn + 1}.`,
      imageCount: 0,
      turnChanges: { turn, files: turn === LOST_TURN || turn === 38 ? 1 : 0, added: 4, removed: 2 },
      actions: { rewind: true, restoreFiles: turn > 30, fork: true }
    })
    items.push({
      kind: 'tool',
      id: `${prefix}-t${turn}`,
      name: 'Read',
      detail: `src/features/step-${turn + 1}.ts`,
      output: `export const step${turn + 1} = true\n`,
      outputTruncated: false,
      isError: false
    })
    items.push({
      kind: 'assistant',
      id: `${prefix}-a${turn}`,
      text: `Step ${turn + 1} is fine: the module exports \`step${turn + 1}\` and nothing imports it twice.`
    })
  }
  return items
}

export function mockTranscripts(): Record<string, ChatItemView[]> {
  return {
    't-links': [
      ...history('links-old', 40),
      {
        kind: 'user',
        id: 'links-u1',
        text: 'Links in the chat open a new app window. Open them in the default browser instead.',
        imageCount: 0,
        turnChanges: turnTotals(LINKS_TURN),
        actions: ALL_ACTIONS
      },
      {
        kind: 'subThread',
        id: 'links-sub',
        subThreadId: 'sub-links-1',
        subKind: 'subagent',
        title: 'Find every place that opens a URL',
        status: 'done'
      },
      {
        kind: 'tool',
        id: 'links-t1',
        name: 'Grep',
        detail: 'window.open|openUrl in src/',
        output:
          'src/features/chat/markdown.tsx:88:  window.open(href)\nsrc/lib/ipc.ts:212:export function openUrl(url: string) {',
        outputTruncated: false,
        isError: false
      },
      {
        kind: 'tool',
        id: 'links-t2',
        name: 'Edit',
        detail: 'src/lib/ipc.ts',
        output:
          "@@ -210,3 +210,5 @@\n-export function openUrl(url: string) {\n-  window.open(url)\n+export function openUrl(url: string) {\n+  if (url.startsWith('file://')) return openInEditor(url)\n+  return invoke('plugin:opener|open_url', { url })",
        outputTruncated: false,
        isError: false
      },
      {
        kind: 'tool',
        id: 'links-t3',
        name: 'Bash',
        detail: 'pnpm check-types',
        output:
          '> mood-code@0.1.0 check-types\n> pnpm --recursive run check-types\n\napps/desktop check-types$ tsc --noEmit\napps/desktop check-types: Done',
        outputTruncated: false,
        isError: false
      },
      {
        kind: 'memory',
        id: 'links-m1',
        summary: 'Links open through the opener plugin, never window.open.',
        undone: false
      },
      { kind: 'assistant', id: 'links-a1', text: LINKS_DONE },
      {
        kind: 'user',
        id: 'links-u2',
        text: 'Is this task ready for version updates?',
        imageCount: 1,
        turnChanges: turnTotals(RELEASE_TURN),
        actions: ALL_ACTIONS
      },
      { kind: 'assistant', id: 'links-a2', text: RELEASE_PLAN }
    ],
    't-layout': [
      {
        kind: 'user',
        id: 'layout-u1',
        text: 'Overhaul the desktop workspace layout: one store for panel sizes, saved per project.',
        imageCount: 0
      },
      {
        kind: 'subThread',
        id: 'layout-sub',
        subThreadId: 'sub-layout-1',
        subKind: 'subagent',
        title: 'Audit panel sizes in state.json',
        status: 'running'
      },
      {
        kind: 'subThread',
        id: 'layout-sub-5',
        subThreadId: 'sub-layout-5',
        subKind: 'subagent',
        title: 'Trace where panels mount',
        status: 'running'
      },
      ...LAYOUT_DONE.map(([subThreadId, title]) => ({
        kind: 'subThread' as const,
        id: `layout-${subThreadId}`,
        subThreadId,
        subKind: 'subagent' as const,
        title,
        status: 'done' as const
      })),
      {
        kind: 'tool',
        id: 'layout-t1',
        name: 'Read',
        detail: 'src/features/workspace/store.ts',
        output: null,
        outputTruncated: false,
        isError: false
      },
      {
        kind: 'tool',
        id: 'layout-t2',
        name: 'Bash',
        detail: 'pnpm vitest run workspace',
        output: 'FAIL  src/features/workspace/store.test.ts > restores sizes\nExpected 320, received undefined',
        outputTruncated: false,
        isError: true
      },
      { kind: 'notice', id: 'layout-n1', text: 'Context compacted to stay under the limit.', tone: 'info' },
      { kind: 'assistant', id: 'layout-a1', text: 'The test fails because sizes are read before the store hydrates. ' }
    ],
    't-signing': [
      {
        kind: 'user',
        id: 'sign-u1',
        text: 'Rotate the updater signing key and update the GitHub secret instructions.',
        imageCount: 0
      },
      {
        kind: 'assistant',
        id: 'sign-a1',
        text: "I'll generate a new key pair with the Tauri CLI. The private key stays in `~/.tauri/` and never enters the repo."
      }
    ],
    't-branch': [
      {
        kind: 'user',
        id: 'branch-u1',
        text: 'The working branch label does not update after I check out another branch.',
        imageCount: 0,
        actions: ALL_ACTIONS
      },
      {
        kind: 'assistant',
        id: 'branch-a1',
        text: 'Fixed: the label now listens to the `HEAD` watcher instead of reading it once on mount.'
      }
    ],
    't-limit': [
      { kind: 'user', id: 'limit-u1', text: 'Add CSV export to the ledger report.', imageCount: 0 },
      {
        kind: 'notice',
        id: 'limit-n1',
        text: 'Usage limit reached. The turn stopped and resumes after the reset.',
        tone: 'error'
      }
    ],
    't-snoozed': [
      { kind: 'user', id: 'snooze-u1', text: 'Tighten the About page copy.', imageCount: 0, actions: ALL_ACTIONS },
      { kind: 'assistant', id: 'snooze-a1', text: 'Tightened the About page; the case studies are next.' }
    ],
    'sub-links-1': [
      {
        kind: 'user',
        id: 'sub-u1',
        text: 'Search the frontend and Rust for window.open, opener and shell calls.',
        imageCount: 0
      },
      {
        kind: 'assistant',
        id: 'sub-a1',
        text: 'Found two call sites: `markdown.tsx:88` and `ipc.ts:212`. Nothing in Rust opens URLs.'
      }
    ],
    'sub-layout-1': [
      {
        kind: 'user',
        id: 'sub2-u1',
        text: 'Read the saved layout and list fields the new store must migrate.',
        imageCount: 0
      }
    ],
    'sub-layout-5': [
      {
        kind: 'user',
        id: 'sub5-u1',
        text: 'Find the components that read panel sizes before the store hydrates.',
        imageCount: 0
      },
      {
        kind: 'tool',
        id: 'sub5-t1',
        name: 'Grep',
        detail: 'panelSizes src/features',
        output: null,
        outputTruncated: false,
        isError: false
      }
    ]
  }
}

export const STREAM_TEXT =
  'I will hydrate the layout store before the panels mount, then migrate the old `panelSizes` field into the per-project map. ' +
  'The migration runs once, keeps unknown keys, and writes the new shape back on the next save. ' +
  'After that I will rerun the workspace tests and the type check.'
