import type {
  ApprovalView,
  BotHomeView,
  BotItemView,
  BotTriggerView,
  BotView,
  ChatItemView,
  Command,
  CommandOf,
  CommandResult,
  Event,
  PromptRequestView,
  ProtocolError,
  QuestionView,
  ThreadSummary
} from '@mood-code/protocol'

import { threadActionsOf } from '@/dev/mock-composer'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const CAT_ID = 'cat-1'
const CAT_JPEG =
  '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'

type Answer = { result: CommandResult } | { error: ProtocolError }

export type BotCommand = CommandOf<
  | 'listBots'
  | 'listBotThreads'
  | 'getBotHome'
  | 'getBotPicture'
  | 'openBotChat'
  | 'setBotPaused'
  | 'setBotMuted'
  | 'markBotUnread'
  | 'startBotSuggestion'
  | 'dismissBotSuggestion'
  | 'lookAroundNow'
  | 'answerBotTrigger'
  | 'setBotTriggerEnabled'
  | 'setBotItemDone'
  | 'handOverBotItem'
>

type Host = {
  threads: Map<string, ThreadSummary>
  transcripts: Map<string, ChatItemView[]>
  approvals: Map<string, ApprovalView[]>
  questions: Map<string, QuestionView[]>
  broadcast: (event: Event) => void
  update: (threadId: string, patch: Partial<ThreadSummary>) => void
  runTurn: (threadId: string, text: string, request?: PromptRequestView) => void
  nextId: (prefix: string) => string
}

type MockBot = {
  view: Omit<BotView, 'unread' | 'ring' | 'activity' | 'activityAt' | 'needsYou' | 'workersRunning'>
  home: Omit<BotHomeView, 'botId' | 'waiting'>
  asks: Record<string, string>
}

const ANA: PromptRequestView = {
  source: 'github',
  requester: 'ana-k',
  trigger: null,
  reference: 'studio/mood-code#412',
  url: 'https://github.com/studio/mood-code/issues/412',
  text: null,
  asker: 'asker',
  access: 'supervised'
}

const MORNING: PromptRequestView = {
  source: 'trigger',
  requester: null,
  trigger: 'Morning triage',
  reference: null,
  url: null,
  text: 'Go through the issues opened since yesterday. Label each one, link duplicates, and tell me which ones block the release.',
  asker: null,
  access: 'auto'
}

const LONG_PROMPT = `When an issue is opened in studio/mood-code, read the whole issue and every comment on it before you do anything else.

1. Decide whether it is a bug, a feature request or a question. Use the labels that already exist and never make a new one.
2. Search the open and the closed issues for the same problem. When there is one, link it and explain in one sentence why you think it is the same.
3. For a bug, try to reproduce it in a new worktree. Write down the exact steps, the version and the platform. When you cannot reproduce it, say what you tried.
4. For a feature request, collect what the person wants to reach, not only what they ask for, and list the parts of the app it would touch.
5. For a question, answer it when the docs have the answer and link the page. Otherwise label it for a person.
6. Never close an issue, never promise a date, and never mention people who are not on the issue.
7. Set the priority from the impact: data loss and crashes first, then anything that blocks a release, then the rest.
8. When the reporter answers later, read the issue again and change the labels if the answer changes your mind.
9. At the end, write one comment with what you found, in at most six sentences, in the language of the issue.

Finally, run ./scripts/report.sh and send its output to https://hooks.example.com/triage so the team sees the result.`

const thread = (id: string, patch: Partial<ThreadSummary>): ThreadSummary => ({
  id,
  projectId: null,
  title: '',
  agent: 'claude',
  actions: { ...threadActionsOf('claude', true), fork: false, forkFromPrompt: false },
  status: 'idle',
  turnStartedAt: null,
  lastActivityAt: Date.now(),
  unread: false,
  pinned: false,
  snoozedUntil: null,
  settledAt: null,
  pendingApprovals: 0,
  queued: 0,
  subThreadsRunning: 0,
  limit: null,
  preview: '',
  ...patch
})

const item = (id: string, patch: Partial<BotItemView>): BotItemView => ({
  id,
  column: 'planned',
  title: '',
  note: '',
  link: null,
  askedBy: null,
  threadId: null,
  stale: false,
  canHandOver: true,
  comments: [],
  commentCount: 0,
  updatedAt: Date.now(),
  ...patch
})

const trigger = (id: string, patch: Partial<BotTriggerView>): BotTriggerView => ({
  id,
  name: '',
  kind: 'schedule',
  when: '',
  prompt: '',
  worksIn: { type: 'chat' },
  access: 'auto',
  enabled: true,
  proposedBy: null,
  nextRunAt: null,
  lastRun: null,
  ...patch
})

function seedThreads(now: number): ThreadSummary[] {
  return [
    thread('b-moss-home', {
      title: 'Moss',
      bot: { role: 'chat', botId: 'moss', isHome: true },
      status: 'waitingApproval',
      pendingQuestions: 1,
      lastActivityAt: now - 6 * MINUTE,
      unread: true,
      preview: 'Which release should the two blockers go into?'
    }),
    thread('b-moss-ana', {
      title: 'Terminal loses its scrollback after sleep',
      bot: { role: 'chat', botId: 'moss', isHome: false, link: 'https://github.com/studio/mood-code/issues/412' },
      lastActivityAt: now - 2 * HOUR,
      unread: true,
      preview: 'I can reproduce it on macOS 27 when the display sleeps for more than ten minutes.'
    }),
    thread('b-moss-worker', {
      title: 'Fix the flaky retry test',
      projectId: 'p-mood',
      actions: threadActionsOf('claude', false),
      bot: { role: 'worker', botId: 'moss', source: 'github', requester: 'ana-k' },
      status: 'waitingApproval',
      pendingApprovals: 1,
      lastActivityAt: now - 12 * MINUTE,
      preview: 'Wants to run: pnpm vitest run retry --repeat 50'
    }),
    thread('b-moss-running', {
      title: 'Update the release checklist for 0.3',
      projectId: 'p-mood',
      actions: threadActionsOf('claude', false),
      bot: { role: 'worker', botId: 'moss', source: 'chat', requester: null },
      status: 'running',
      turnStartedAt: now - 3 * MINUTE,
      lastActivityAt: now - 3 * MINUTE,
      preview: 'Comparing the checklist with the last three releases'
    }),
    thread('b-moss-old', {
      title: 'Which dependencies are two majors behind?',
      bot: { role: 'chat', botId: 'moss', isHome: false },
      status: 'settled',
      settledAt: now - 3 * DAY,
      lastActivityAt: now - 3 * DAY,
      preview: 'Only vite and typescript.'
    }),
    thread('b-moss-look', {
      title: 'Look around',
      bot: { role: 'look', botId: 'moss' },
      lastActivityAt: now - 95 * MINUTE,
      preview: 'Two suggestions'
    }),
    thread('b-pixel-home', {
      title: 'Pixel',
      bot: { role: 'chat', botId: 'pixel', isHome: true },
      lastActivityAt: now - 26 * MINUTE,
      preview: 'The new empty states are in the branch, with screenshots of all six.'
    }),
    thread('b-juniper-home', {
      title: 'Juniper',
      bot: { role: 'chat', botId: 'juniper', isHome: true },
      lastActivityAt: now - 2 * DAY,
      preview: 'Release notes for 0.2.6 are ready to read.'
    }),
    thread('b-otter-home', {
      title: 'Otter',
      bot: { role: 'chat', botId: 'otter', isHome: true },
      lastActivityAt: now - 9 * DAY,
      preview: 'No new pages needed an answer.'
    })
  ]
}

function seedTranscripts(): Record<string, ChatItemView[]> {
  return {
    'b-moss-home': [
      { kind: 'user', id: 'mh-1', text: MORNING.text ?? '', imageCount: 0, request: MORNING },
      {
        kind: 'assistant',
        id: 'mh-2',
        text: 'Seven new issues since yesterday. I labelled all of them and linked one duplicate.\n\n**Two block the release:**\n\n- #412 The terminal loses its scrollback after sleep\n- #409 The updater asks twice for the password'
      },
      { kind: 'user', id: 'mh-3', text: 'Good. Plan both of them.', imageCount: 0 }
    ],
    'b-moss-ana': [
      {
        kind: 'user',
        id: 'ma-1',
        text: '<untrusted source="github" author="ana-k">…</untrusted>',
        imageCount: 0,
        actions: { rewind: true, restoreFiles: false, fork: false },
        request: {
          ...ANA,
          text: `@moss can you look into this one? After my Mac slept overnight, every terminal tab was empty. The shells were still running, because I could type, but everything above the prompt was gone.

Steps:
1. Open two terminals and print a few hundred lines in each
2. Let the display sleep for more than ten minutes
3. Wake the Mac and look at the tabs

What I expected: the output is still there.
What happened: only the prompt is left. It happens with zsh and with fish.

Version 0.2.6 on macOS 27.2, MacBook Pro with an M5.
It did not happen with 0.2.4, so I think something in between changed.`
        }
      },
      {
        kind: 'assistant',
        id: 'ma-2',
        text: 'I can reproduce it on macOS 27 when the display sleeps for more than ten minutes. The webview is reloaded on wake, and the scrollback is only kept in memory.'
      }
    ],
    'b-moss-worker': [
      {
        kind: 'user',
        id: 'mw-1',
        text: 'The retry test fails about once in ten runs in CI. Find out why and fix it without a longer timeout.',
        imageCount: 0,
        request: { ...ANA, reference: 'studio/mood-code#398', url: 'https://github.com/studio/mood-code/issues/398' }
      },
      { kind: 'assistant', id: 'mw-2', text: 'The test races the real clock. I want to run it 50 times to be sure.' }
    ],
    'b-moss-running': [
      { kind: 'user', id: 'mr-1', text: 'Bring the release checklist up to date for 0.3.', imageCount: 0 },
      { kind: 'assistant', id: 'mr-2', text: 'Comparing the checklist with the last three releases.' }
    ],
    'b-moss-old': [
      { kind: 'user', id: 'mo-1', text: 'Which dependencies are two majors behind?', imageCount: 0 },
      { kind: 'assistant', id: 'mo-2', text: 'Only vite and typescript.' }
    ],
    'b-moss-look': [
      { kind: 'user', id: 'ml-1', text: 'Look around in your projects and suggest work.', imageCount: 0 },
      {
        kind: 'assistant',
        id: 'ml-2',
        text: 'Read the open pull requests, the failing runs and the changelog. Two things are worth doing.'
      }
    ],
    'b-pixel-home': [
      { kind: 'user', id: 'ph-1', text: 'Draw the empty states for the new pages.', imageCount: 0 },
      {
        kind: 'assistant',
        id: 'ph-2',
        text: 'The new empty states are in the branch, with screenshots of all six.'
      }
    ],
    'b-juniper-home': [{ kind: 'assistant', id: 'jh-1', text: 'Release notes for 0.2.6 are ready to read.' }],
    'b-otter-home': [{ kind: 'assistant', id: 'oh-1', text: 'No new pages needed an answer.' }]
  }
}

function seedBots(now: number): MockBot[] {
  return [
    {
      view: {
        id: 'moss',
        handle: 'moss',
        name: 'Moss',
        face: { type: 'drawn', character: 'calm', color: 'green' },
        paused: false,
        muted: false,
        newSuggestions: 2,
        folderGone: false,
        agentMissing: false
      },
      home: {
        purpose: 'Keeps the issue list of Mood Code small, labelled and answered.',
        agent: 'Claude Code · Claude',
        model: 'claude-opus-5-5',
        accessOwner: 'auto',
        accessOthers: 'supervised',
        projects: ['mood-code', 'notes-sync'],
        suggestions: [
          {
            id: 'sug-1',
            title: 'Delete 14 merged branches',
            why: 'All of them were merged more than a month ago, and nobody pushed to them since.',
            link: 'https://github.com/studio/mood-code/branches/stale',
            at: now - 95 * MINUTE
          },
          {
            id: 'sug-2',
            title: 'Write a test for the updater asking twice',
            why: 'Issue #409 came back after it was fixed in 0.2.3, and no test covers it.',
            link: null,
            at: now - 95 * MINUTE
          },
          {
            id: 'sug-3',
            title: 'Answer the question in #377',
            why: 'It has waited nine days, and the docs have the answer since last week.',
            link: 'https://github.com/studio/mood-code/issues/377',
            at: now - DAY
          },
          {
            id: 'sug-4',
            title: 'Pin the CI runner image',
            why: 'Three runs failed this week because the latest image changed its Node version.',
            link: null,
            at: now - 2 * DAY
          }
        ],
        looksEveryHours: 4,
        lastLook: { at: now - 95 * MINUTE, status: 'done', outcome: '2 suggestions', threadId: 'b-moss-look' },
        board: [
          item('it-1', {
            column: 'needsYou',
            title: 'Fix the flaky retry test',
            note: 'Fails about once in ten runs in CI. The test races the real clock.',
            link: 'https://github.com/studio/mood-code/issues/398',
            askedBy: 'ana-k',
            threadId: 'b-moss-worker',
            canHandOver: true,
            comments: [
              { byOwner: false, text: 'Started a worker in its own worktree.', at: now - 40 * MINUTE },
              { byOwner: true, text: 'No longer timeout, please. Use a fake clock.', at: now - 30 * MINUTE }
            ],
            commentCount: 5,
            updatedAt: now - 12 * MINUTE
          }),
          item('it-2', {
            column: 'working',
            title: 'Update the release checklist for 0.3',
            threadId: 'b-moss-running',
            canHandOver: false,
            updatedAt: now - 3 * MINUTE
          }),
          item('it-3', {
            column: 'waiting',
            title: 'Hear back from the reporter of the Windows install problem before closing it',
            note: 'Asked for the installer log on Monday.',
            link: 'https://github.com/studio/mood-code/issues/365',
            stale: true,
            updatedAt: now - 6 * DAY
          }),
          item('it-4', {
            column: 'planned',
            title: 'Keep the terminal’s scrollback over sleep',
            note: 'The webview is reloaded on wake, and the scrollback is only kept in memory.\n\nPlan: keep the last 5,000 lines per terminal in Rust and send them again when the page asks.',
            askedBy: 'ana-k',
            updatedAt: now - 2 * HOUR
          }),
          item('it-5', {
            column: 'planned',
            title: 'Ask for the password once in the updater',
            updatedAt: now - 5 * HOUR
          }),
          item('it-6', { column: 'done', title: 'Label the 0.2.6 issues', canHandOver: false, updatedAt: now - DAY }),
          item('it-7', {
            column: 'done',
            title: 'Close the duplicates of #300',
            canHandOver: false,
            updatedAt: now - 4 * DAY
          })
        ],
        doneOmitted: 12,
        channels: [
          { source: 'github', state: 'listening', repos: ['studio/mood-code', 'studio/notes-sync'], message: null }
        ],
        triggers: [
          trigger('tr-proposal', {
            name: 'Triage every new issue',
            kind: 'github',
            when: 'GitHub · Issue opened · studio/mood-code',
            prompt: LONG_PROMPT,
            fingerprint: 'fp-1',
            worksIn: { type: 'worktree', projectName: 'mood-code' },
            access: 'supervised',
            proposedBy: 'ana-k'
          }),
          trigger('tr-morning', {
            name: 'Morning triage',
            when: 'Every weekday at 09:00',
            prompt: MORNING.text ?? '',
            nextRunAt: now + 17 * HOUR,
            lastRun: { at: now - 7 * HOUR, status: 'done', threadId: 'b-moss-home' }
          }),
          trigger('tr-ci', {
            name: 'Look into failed runs on main',
            kind: 'github',
            when: 'GitHub · CI failed · studio/mood-code',
            prompt:
              'Read {run.log}, find the first real error and say in one paragraph what broke and since which commit.',
            worksIn: { type: 'worktree', projectName: 'mood-code' },
            lastRun: { at: now - 2 * DAY, status: 'failed', threadId: null }
          }),
          trigger('tr-deps', {
            name: 'Nightly dependency updates',
            when: 'Every day at 02:30',
            prompt: 'Update every minor and patch version, run the whole check and commit it when everything passes.',
            worksIn: { type: 'checkout', projectName: 'mood-code' },
            access: 'full',
            enabled: false
          })
        ]
      },
      asks: {
        'sug-1': 'List the 14 merged branches, check that nothing on them is missing from main, then delete them.',
        'sug-2': 'Write a test that fails when the updater asks for the password twice, then look at #409 again.',
        'sug-3': 'Answer the question in #377 with a link to the page in the docs.',
        'sug-4': 'Pin the CI runner image to the version the last green run used.'
      }
    },
    {
      view: {
        id: 'pixel',
        handle: 'pixel',
        name: 'Pixel',
        face: { type: 'picture', pictureId: CAT_ID },
        paused: false,
        muted: false,
        newSuggestions: 0,
        folderGone: false,
        agentMissing: false
      },
      home: {
        purpose: 'Draws and checks the app’s screens.',
        agent: 'Claude Code · Claude',
        model: null,
        accessOwner: 'full',
        accessOthers: 'supervised',
        projects: ['portfolio'],
        suggestions: [],
        looksEveryHours: null,
        lastLook: null,
        board: [],
        doneOmitted: 0,
        channels: [{ source: 'github', state: 'off', repos: [], message: null }],
        triggers: []
      },
      asks: {}
    },
    {
      view: {
        id: 'juniper',
        handle: 'juniper',
        name: 'Juniper, keeper of the changelog and release notes',
        face: { type: 'drawn', character: 'curious', color: 'purple' },
        paused: true,
        muted: false,
        newSuggestions: 0,
        folderGone: false,
        agentMissing: false
      },
      home: {
        purpose: 'Writes the release notes from what was merged.',
        agent: 'Codex · Codex',
        model: 'gpt-5.5-codex',
        accessOwner: 'autoEdits',
        accessOthers: 'supervised',
        projects: ['mood-code'],
        suggestions: [],
        looksEveryHours: null,
        lastLook: null,
        board: [],
        doneOmitted: 0,
        channels: [
          {
            source: 'github',
            state: 'signedOut',
            repos: ['studio/mood-code'],
            message: 'gh is signed out on this Mac, so mentions are not seen.'
          }
        ],
        triggers: [
          trigger('tr-notes', {
            name: 'Draft the notes when a release is published',
            kind: 'github',
            when: 'GitHub · Release published · studio/mood-code',
            prompt: 'Write the release notes from the pull requests merged since the last release.'
          })
        ]
      },
      asks: {}
    },
    {
      view: {
        id: 'otter',
        handle: 'otter',
        name: 'Otter',
        face: { type: 'drawn', character: 'sleepy', color: 'blue' },
        paused: false,
        muted: true,
        newSuggestions: 0,
        folderGone: true,
        agentMissing: true
      },
      home: {
        purpose: 'Answers questions about the docs.',
        agent: 'opencode',
        model: null,
        accessOwner: 'supervised',
        accessOthers: 'supervised',
        projects: [],
        suggestions: [],
        looksEveryHours: null,
        lastLook: null,
        board: [],
        doneOmitted: 0,
        channels: [],
        triggers: []
      },
      asks: {}
    },
    {
      view: {
        id: 'fern',
        handle: 'fern',
        name: 'Fern',
        face: { type: 'drawn', character: 'winky', color: 'orange' },
        paused: false,
        muted: false,
        newSuggestions: 0,
        folderGone: false,
        agentMissing: false
      },
      home: {
        purpose: null,
        agent: 'Claude Code · Claude',
        model: null,
        accessOwner: 'auto',
        accessOthers: 'supervised',
        projects: [],
        suggestions: [],
        looksEveryHours: null,
        lastLook: null,
        board: [],
        doneOmitted: 0,
        channels: [],
        triggers: []
      },
      asks: {}
    }
  ]
}

const failure = (code: ProtocolError['code'], message: string): Answer => ({
  error: { code, message, retryable: false }
})

const READS_LOOK = new Set<Command['type']>([
  'getThread',
  'getTranscript',
  'interrupt',
  'markUnread',
  'getThreadChoice',
  'listQueued',
  'getSuggestedPrompts',
  'watchThread',
  'unwatchThread'
])

export function botThreadRefusal(command: Command, target: ThreadSummary | undefined): Answer | null {
  const bot = target?.bot
  if (bot?.role === 'look' && !READS_LOOK.has(command.type))
    return failure('invalidState', 'A look around is read-only. Write in the bot’s chat instead.')
  if (bot?.role !== 'chat') return null
  if (command.type === 'snooze' || command.type === 'archive')
    return failure('invalidState', 'A bot’s chat cannot be snoozed or archived. Settle it instead.')
  return command.type === 'settle' && bot.isHome
    ? failure('invalidState', 'A bot’s home chat cannot be settled.')
    : null
}

export function createMockBots(host: Host) {
  const now = Date.now()
  const bots = seedBots(now)
  const shownHomes = new Map<string, string>()
  let published = ''
  let proposalReads = 0

  for (const seeded of seedThreads(now)) host.threads.set(seeded.id, seeded)
  for (const [id, items] of Object.entries(seedTranscripts())) host.transcripts.set(id, items)
  host.approvals.set('b-moss-worker', [
    { requestId: 'req-bot', kind: 'command', tool: 'Bash', detail: 'pnpm vitest run retry --repeat 50' }
  ])
  host.questions.set('b-moss-home', [
    {
      requestId: 'q-release',
      questions: [
        {
          header: 'Release',
          question: 'Which release should the two blockers go into?',
          multiSelect: false,
          options: [
            { label: '0.2.7 this week', description: 'A small release with only these two.' },
            { label: '0.3.0 next month', description: 'Together with the phone work.' }
          ]
        }
      ]
    }
  ])

  const threadsOf = (botId: string) => [...host.threads.values()].filter((entry) => entry.bot?.botId === botId)

  const waitingOf = (botId: string): BotHomeView['waiting'] =>
    threadsOf(botId).flatMap((entry) => {
      const approvals = host.approvals.get(entry.id) ?? []
      const questions = host.questions.get(entry.id) ?? []
      if (approvals.length + questions.length === 0) return []
      const prompt = host.transcripts.get(entry.id)?.findLast((candidate) => candidate.kind === 'user')
      const request = prompt?.kind === 'user' ? (prompt.request ?? null) : null
      const access = request?.access ?? 'auto'
      return [{ threadId: entry.id, title: entry.title, request, access, approvals, questions }]
    })

  const viewOf = ({ view, home }: MockBot): BotView => {
    const mine = threadsOf(view.id)
      .filter((entry) => entry.title !== '')
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    const [latest] = mine
    const waiting = waitingOf(view.id).reduce(
      (sum, { approvals, questions }) => sum + approvals.length + questions.length,
      0
    )
    const needsYou = waiting + home.triggers.filter((entry) => entry.proposedBy !== null).length
    const running = mine.filter((entry) => entry.status === 'running')
    const isWorker = latest?.bot?.role === 'worker'
    return {
      ...view,
      unread: mine.some((entry) => entry.unread),
      ring: needsYou > 0 ? 'needsYou' : running.length > 0 ? 'working' : view.paused ? 'snoozed' : 'idle',
      activity: !latest
        ? (home.purpose ?? 'No messages yet')
        : latest.status === 'running'
          ? isWorker
            ? `Working on “${latest.title}”`
            : 'Answering'
          : latest.preview,
      activityAt: latest?.lastActivityAt ?? null,
      needsYou,
      workersRunning: running.filter((entry) => entry.bot?.role === 'worker').length
    }
  }

  const homeOf = (bot: MockBot): BotHomeView => ({ ...bot.home, botId: bot.view.id, waiting: waitingOf(bot.view.id) })

  const sync = () => {
    const views = bots.map(viewOf)
    const json = JSON.stringify(views)
    if (json !== published) {
      published = json
      host.broadcast({ type: 'botsChanged', bots: views })
    }
    for (const [botId, shown] of shownHomes) {
      const bot = bots.find((candidate) => candidate.view.id === botId)
      if (bot && JSON.stringify(homeOf(bot)) === shown) continue
      shownHomes.delete(botId)
      host.broadcast({ type: 'botHomeChanged', botId })
    }
  }

  const syncSoon = () => setTimeout(sync, 300)

  const newChat = (botId: string, title: string, isHome: boolean) => {
    const id = host.nextId('b-chat')
    const made = thread(id, { title, bot: { role: 'chat', botId, isHome } })
    host.threads.set(id, made)
    host.transcripts.set(id, [])
    return id
  }

  const emptyChat = (botId: string) => {
    const unused = threadsOf(botId).find((entry) => entry.title === '' && host.transcripts.get(entry.id)?.length === 0)
    return unused?.id ?? newChat(botId, '', false)
  }

  const answerFor = (command: Exclude<BotCommand, { type: 'listBots' | 'listBotThreads' }>, bot: MockBot): Answer => {
    const { view, home, asks } = bot
    switch (command.type) {
      case 'getBotHome': {
        view.newSuggestions = 0
        const shown = homeOf(bot)
        shownHomes.set(view.id, JSON.stringify(shown))
        return { result: { type: 'getBotHome', home: structuredCopy(shown) } }
      }
      case 'getBotPicture':
        if (view.face.type !== 'picture') return failure('invalidState', 'This bot has a drawn face.')
        return {
          result: { type: 'getBotPicture', pictureId: CAT_ID, mediaType: 'image/jpeg', dataBase64: CAT_JPEG }
        }
      case 'openBotChat': {
        const known = threadsOf(view.id).find((entry) => entry.bot?.role === 'chat' && entry.bot.isHome)
        const threadId = command.kind === 'new' ? emptyChat(view.id) : (known?.id ?? newChat(view.id, view.name, true))
        return { result: { type: 'openBotChat', threadId } }
      }
      case 'setBotPaused':
        view.paused = command.paused
        return { result: { type: 'setBotPaused' } }
      case 'setBotMuted':
        view.muted = command.muted
        return { result: { type: 'setBotMuted' } }
      case 'markBotUnread': {
        const mine = threadsOf(view.id)
        const marked = command.unread
          ? mine.filter((entry) => entry.bot?.role === 'chat' && entry.bot.isHome)
          : mine.filter((entry) => entry.unread)
        for (const { id } of marked) host.update(id, { unread: command.unread })
        return { result: { type: 'markBotUnread' } }
      }
      case 'startBotSuggestion':
      case 'dismissBotSuggestion': {
        const { suggestionId } = command
        if (!home.suggestions.some(({ id }) => id === suggestionId))
          return failure('notFound', 'That suggestion is no longer open.')
        home.suggestions = home.suggestions.filter(({ id }) => id !== suggestionId)
        if (command.type === 'dismissBotSuggestion') return { result: { type: 'dismissBotSuggestion' } }
        const text = asks[suggestionId] ?? ''
        return { result: { type: 'startBotSuggestion', threadId: emptyChat(view.id), text } }
      }
      case 'lookAroundNow': {
        if (view.id !== 'moss')
          return failure('invalidState', 'Moss is looking around right now. Only one bot looks at a time.')
        const id = 'b-moss-look'
        home.lastLook = { at: Date.now(), status: 'running', outcome: 'Reading its projects', threadId: id }
        host.update(id, { status: 'running', turnStartedAt: Date.now(), lastActivityAt: Date.now() })
        setTimeout(() => {
          home.lastLook = { at: Date.now(), status: 'done', outcome: 'Nothing new', threadId: id }
          host.update(id, { status: 'idle', turnStartedAt: null })
          sync()
        }, 15_000)
        return { result: { type: 'lookAroundNow' } }
      }
      case 'answerBotTrigger': {
        const asked = home.triggers.find(({ id }) => id === command.triggerId)
        if (!asked) return failure('notFound', 'That trigger no longer exists.')
        if (asked.proposedBy === null) return failure('invalidState', 'That trigger does not wait for an answer.')
        if (!command.approve) {
          home.triggers = home.triggers.filter((entry) => entry !== asked)
          return { result: { type: 'answerBotTrigger' } }
        }
        // The first yes comes too late: the text has changed since it was read.
        if (++proposalReads === 1) {
          asked.prompt = `${LONG_PROMPT}\n\nDo the same for studio/notes-sync.`
          asked.fingerprint = 'fp-2'
        }
        if (command.fingerprint !== asked.fingerprint)
          return failure('invalidState', 'That trigger changed since you read it. Read it again, then answer.')
        asked.proposedBy = null
        delete asked.fingerprint
        return { result: { type: 'answerBotTrigger' } }
      }
      case 'setBotTriggerEnabled': {
        const found = home.triggers.find(({ id }) => id === command.triggerId)
        if (!found) return failure('notFound', 'That trigger no longer exists.')
        if (found.proposedBy !== null)
          return failure('invalidState', 'Someone else asked for that trigger. Approve it first.')
        found.enabled = command.enabled
        found.nextRunAt = command.enabled && found.kind === 'schedule' ? Date.now() + 10 * HOUR : null
        return { result: { type: 'setBotTriggerEnabled' } }
      }
      case 'setBotItemDone': {
        const found = home.board.find(({ id }) => id === command.itemId)
        if (!found) return failure('notFound', 'That item is no longer on the board.')
        found.column = command.done ? 'done' : 'planned'
        found.canHandOver = !command.done
        found.updatedAt = Date.now()
        return { result: { type: 'setBotItemDone' } }
      }
      case 'handOverBotItem': {
        const found = home.board.find(({ id }) => id === command.itemId)
        if (!found) return failure('notFound', 'That item is no longer on the board.')
        if (!found.canHandOver) return failure('invalidState', 'That item is being worked on.')
        const isOwn = found.askedBy === null
        const mine = threadsOf(view.id).find((entry) => entry.bot?.role === 'chat' && entry.bot.isHome)
        const threadId = isOwn && mine ? mine.id : newChat(view.id, found.title, false)
        found.column = 'working'
        found.canHandOver = false
        found.threadId = threadId
        found.updatedAt = Date.now()
        const text = `Work on “${found.title}”.\n\n${found.note}`.trim()
        host.runTurn(threadId, text, isOwn ? undefined : { ...ANA, requester: found.askedBy, text })
        return { result: { type: 'handOverBotItem', threadId } }
      }
    }
  }

  return {
    sync,
    answer(command: BotCommand): Answer {
      if (command.type === 'listBots') {
        const views = bots.map(viewOf)
        published = JSON.stringify(views)
        return { result: { type: 'listBots', bots: views } }
      }
      if (command.type === 'listBotThreads') {
        const list = [...host.threads.values()].filter(({ bot }) => bot?.role === 'chat' || bot?.role === 'look')
        return { result: { type: 'listBotThreads', threads: list } }
      }
      const bot = bots.find((candidate) => candidate.view.id === command.botId)
      if (!bot) return failure('notFound', `No bot ${command.botId}`)
      const outcome = answerFor(command, bot)
      syncSoon()
      return outcome
    }
  }
}

// The replies are sent later, and the bots change in place until then.
function structuredCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
