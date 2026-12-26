import type { JobActionKind, JobCard, JobDetail, JobKind, JobMainAction, JobStage } from '@mood-code/protocol'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export type Phase = 'pending' | 'queued' | 'needsYou' | 'paused' | 'implementing' | 'toReview' | 'merging' | 'finished'

export type MockJob = {
  phase: Phase
  // What needs the user, by the desktop's name for it.
  why: string | null
  card: JobCard
  detail: Omit<JobDetail, 'card'>
  report?: string
}

type Seed = {
  id: string
  title: string
  phase: Phase
  projectId?: string | null
  why?: string
  text?: string
  warn?: boolean
  kind?: JobKind
  wave?: number
  at?: JobStage
  card?: Partial<JobCard>
  detail?: Partial<JobDetail>
  report?: string
}

const KIND_LABELS: Record<JobKind, string> = { research: 'Research', small: 'Small change', code: 'Code change' }
const RECIPES: Record<JobKind, [string, string]> = {
  research: ['read', 'Read and report'],
  small: ['quick', 'Build and check'],
  code: ['full', 'Plan, build, check, review']
}
const STAGES: Record<JobKind, [JobStage, string][]> = {
  research: [['build', 'Read']],
  small: [
    ['build', 'Build'],
    ['check', 'Check']
  ],
  code: [
    ['plan', 'Plan'],
    ['build', 'Build'],
    ['check', 'Check'],
    ['review', 'Review']
  ]
}

const NEEDS_YOU: Record<string, { actions: JobActionKind[]; main: JobMainAction | null }> = {
  planReady: { actions: ['answerPlan', 'pause', 'stop'], main: { action: 'answerPlan', label: 'Read the plan' } },
  question: { actions: ['answer', 'pause', 'stop'], main: { action: 'answer', label: 'Answer' } },
  checkAsks: {
    actions: ['allowCheck', 'takeAsIs', 'askChanges', 'throwAway'],
    main: { action: 'allowCheck', label: 'Run the check' }
  },
  checkFailed: {
    actions: ['checkAgain', 'takeAsIs', 'askChanges', 'stop', 'throwAway'],
    main: { action: 'checkAgain', label: 'Check again' }
  },
  inputsChanged: { actions: ['takeAsIs', 'askChanges', 'checkAgain', 'throwAway'], main: null },
  noProject: { actions: ['pickProject', 'close', 'delete'], main: { action: 'pickProject', label: 'Pick a project' } },
  failed: { actions: ['start', 'stop', 'close', 'delete'], main: { action: 'start', label: 'Try again' } },
  heldBack: {
    actions: ['goOnWithout', 'when', 'unqueue', 'close', 'delete'],
    main: { action: 'goOnWithout', label: 'Go on without it' }
  },
  conflict: {
    actions: ['letAgentMerge', 'merge', 'askChanges', 'ship', 'finish', 'throwAway'],
    main: { action: 'letAgentMerge', label: 'Let the agent solve it' }
  },
  filesChanged: {
    actions: ['merge', 'askChanges', 'checkAgain', 'ship', 'finish', 'throwAway'],
    main: { action: 'merge', label: 'Merge again…' }
  }
}

function movesOf(phase: Phase, why: string | null, card: JobCard): Pick<JobCard, 'actions' | 'main'> {
  switch (phase) {
    case 'pending':
      return { actions: ['start', 'queue', 'close', 'delete'], main: null }
    case 'queued':
      return { actions: ['start', 'when', 'unqueue', 'close', 'delete'], main: null }
    case 'paused':
      return { actions: ['start', 'stop', 'close', 'delete'], main: { action: 'start', label: 'Resume' } }
    case 'implementing':
      return { actions: ['handIn', 'stopForReview', 'pause', 'stop'], main: null }
    case 'merging':
      return { actions: ['cancelMerge'], main: null }
    case 'toReview':
      return card.added + card.removed === 0
        ? { actions: ['finish', 'askChanges', 'delete'], main: { action: 'finish', label: 'Finish' } }
        : {
            actions: ['merge', 'askChanges', 'checkAgain', 'ship', 'finish', 'throwAway'],
            main: { action: 'merge', label: 'Merge…' }
          }
    case 'finished':
      return { actions: ['delete'], main: null }
    case 'needsYou':
      return NEEDS_YOU[why ?? ''] ?? { actions: ['pause', 'stop'], main: null }
  }
}

const COLUMN = {
  pending: 'pending',
  queued: 'waiting',
  needsYou: 'waiting',
  paused: 'waiting',
  implementing: 'implementing',
  merging: 'done',
  toReview: 'done',
  finished: 'done'
} as const

function groupOf(phase: Phase, wave: number | null): JobCard['group'] {
  switch (phase) {
    case 'pending':
    case 'implementing':
      return null
    case 'queued':
      return wave === null ? 'planned' : 'wave'
    case 'merging':
      return 'toReview'
    case 'needsYou':
    case 'paused':
    case 'toReview':
    case 'finished':
      return phase
  }
}

function stagesOf(kind: JobKind, phase: Phase, at: JobStage): JobCard['stages'] {
  const stages = STAGES[kind]
  const now = Math.max(
    0,
    stages.findIndex(([stage]) => stage === at)
  )
  const isAhead = phase === 'pending' || phase === 'queued'
  const isDone = phase === 'toReview' || phase === 'finished' || phase === 'merging'
  return stages.map(([stage, label], index) => ({
    stage,
    label,
    state: isAhead
      ? 'ahead'
      : isDone || index < now
        ? 'done'
        : index > now
          ? 'ahead'
          : phase === 'needsYou'
            ? 'stuck'
            : 'now'
  }))
}

// Moves the job and works out everything that follows from where it is.
export function place(
  job: MockJob,
  phase: Phase,
  change: { why?: string; text?: string; warn?: boolean; wave?: number | null } = {}
): MockJob {
  const wave = change.wave === undefined ? (phase === 'queued' ? job.card.wave : null) : change.wave
  const why = change.why ?? null
  const at = job.card.stages.find(({ state }) => state === 'now' || state === 'stuck')?.stage ?? 'build'
  const base: JobCard = {
    ...job.card,
    column: COLUMN[phase],
    group: groupOf(phase, wave),
    wave,
    reason: change.text === undefined ? null : { kind: why ?? phase, text: change.text, warn: change.warn ?? false },
    stages: stagesOf(job.card.kind, phase, at),
    open: phase === 'implementing' || phase === 'merging'
  }
  return {
    ...job,
    phase,
    why,
    card: { ...base, ...movesOf(phase, why, base) },
    detail: { ...job.detail, reasonText: null }
  }
}

let order = 0

export function mockJob(seed: Seed, now: number): MockJob {
  const { id, title, phase, kind = 'code', why, at = 'build', projectId = 'p-mood', wave } = seed
  const [recipe, recipeLabel] = RECIPES[kind]
  const card: JobCard = {
    id,
    title,
    projectId,
    column: 'pending',
    group: null,
    wave: wave ?? null,
    sort: [0, ++order, now],
    kind,
    kindLabel: KIND_LABELS[kind],
    stages: stagesOf(kind, phase, at),
    reason: null,
    tags: [],
    agent: 'Claude',
    model: 'Opus 5.5',
    workedMs: 0,
    costUsd: null,
    added: 0,
    removed: 0,
    subThreads: 0,
    threadId: null,
    open: false,
    readOnly: kind === 'research',
    main: null,
    actions: [],
    ...seed.card
  }
  const { card: _card, ...detail } = seed.detail ?? {}
  const placed = place(
    {
      phase,
      why: null,
      card,
      detail: {
        reasonText: null,
        description: '',
        descriptionTruncated: false,
        quote: null,
        imageCount: 0,
        fileNames: [],
        points: [],
        recipe,
        recipeLabel,
        reviewWanted: kind === 'code',
        choice: null,
        origin: null,
        askedBy: null,
        textBy: null,
        after: [],
        startAt: null,
        branch: null,
        base: null,
        plan: null,
        handIn: null,
        report: seed.report === undefined ? null : { at: now - 2 * HOUR, chars: seed.report.length },
        hasChanges: card.added + card.removed > 0,
        check: null,
        review: null,
        problemOutput: null,
        overlaps: [],
        timeline: [{ at: now - 26 * HOUR, text: 'Added to Pending' }],
        ...detail
      },
      ...(seed.report !== undefined && { report: seed.report })
    },
    phase,
    { why, text: seed.text, warn: seed.warn, wave: wave ?? null }
  )
  return { ...placed, detail: { ...placed.detail, reasonText: seed.detail?.reasonText ?? null } }
}

const LONG_OUTPUT = [
  '> vitest run',
  '',
  ...Array.from(
    { length: 180 },
    (_, index) => ` ✓ src/features/export/case-${index + 1}.test.ts (${(index % 9) + 1} tests) ${(index % 40) + 3}ms`
  ),
  '',
  ' FAIL  src/features/export/csv.test.ts > quotes a field that holds a separator',
  "AssertionError: expected 'a;b' to be '\"a;b\"' // Object.is equality",
  '',
  '- Expected',
  '+ Received',
  '',
  '- "a;b"',
  '+ a;b',
  '',
  ' ❯ src/features/export/csv.test.ts:41:23',
  '     39|   it("quotes a field that holds a separator", () => {',
  '     40|     const line = toLine(["a;b"], { separator: ";" })',
  '     41|     expect(line).toBe(\'"a;b"\')',
  '       |                  ^',
  '     42|   })',
  '',
  ' Test Files  1 failed | 180 passed (181)',
  '      Tests  1 failed | 903 passed (904)',
  '   Duration  38.20s'
].join('\n')

const PLAN = `## What I will do

1. Read the settings once at start and keep them in a store.
2. Move the three places that read the file into that store.
3. Write the file at most once a second, and once more when the app quits.

## What I leave alone

- The format of the file. Old versions can still read it.
- \`settings.lock\`: it is only for the updater.

**One question.** The theme preview writes on every hover today. I would stop that, so a preview is lost when the app crashes.`

const REPORT = `# Which local model fits the commit messages?

**Short answer: Qwen 2.5 Coder 7B.** It writes a usable message for 46 of 50 commits, needs 5.2 GB of memory and answers in 1.9 seconds on this Mac.

## How I tested

I took the last 50 commits of \`mood-code\`, gave each model the diff without the message, and compared the result with what you wrote.

| Model | Usable | Seconds | Memory |
| --- | --- | --- | --- |
| Qwen 2.5 Coder 7B | 46 of 50 | 1.9 | 5.2 GB |
| Llama 3.2 3B | 31 of 50 | 0.8 | 2.4 GB |
| Phi 4 Mini | 38 of 50 | 1.4 | 3.1 GB |

## What went wrong

- Llama 3.2 invents a scope in 9 commits.
- Phi 4 Mini writes a body although the prompt forbids it.
- All three are weak when a commit touches more than 20 files.

\`\`\`sh
ollama pull qwen2.5-coder:7b
ollama run qwen2.5-coder:7b < prompt.txt
\`\`\`

${Array.from({ length: 24 }, (_, index) => `### Commit ${index + 1}\n\nThe model named the right area and the right reason. I would have shortened the subject by ${(index % 5) + 2} words, and nothing else.`).join('\n\n')}
`

const MOSS = { name: 'ana-k', access: 'supervised' as const, url: 'https://github.com/acme/mood-code/issues/212' }

export function seedJobs(now: number): MockJob[] {
  const seeds: Seed[] = [
    // Pending
    {
      id: 'j-shortcut',
      title: 'A shortcut that opens the job board from anywhere',
      phase: 'pending',
      kind: 'small',
      detail: { description: 'Command Shift J, and it has to work while the editor has the focus.' }
    },
    {
      id: 'j-flaky',
      title: 'Find out why the socket test fails about once in twenty runs on the build machine and never on a laptop',
      phase: 'pending',
      card: { tags: [{ kind: 'addedBy', text: 'Added by an agent', warn: false }] },
      detail: {
        description: 'The log is in `ci/logs`. It began after the reconnect work.',
        origin: { type: 'thread', threadId: 't-links', title: 'Open links in the browser' }
      }
    },
    {
      id: 'j-issue',
      title: 'Exported CSV opens with broken umlauts in Excel',
      phase: 'pending',
      card: { tags: [{ kind: 'textBy', text: 'Text by jonas-w', warn: false }] },
      detail: {
        textBy: 'jonas-w',
        origin: { type: 'issue', key: '#198', url: 'https://github.com/acme/mood-code/issues/198' },
        quote: {
          label: 'Issue #198',
          url: 'https://github.com/acme/mood-code/issues/198',
          text: 'Export the list as CSV and open it in Excel on Windows. “Müller” becomes “MÃ¼ller”. A byte order mark at the start of the file would fix it.'
        }
      }
    },
    {
      id: 'j-ledger',
      title: 'Round the totals to cents before they are compared',
      phase: 'pending',
      projectId: 'p-ledger',
      kind: 'small'
    },

    // Waiting: needs you
    {
      id: 'j-plan',
      title: 'Write the settings file once instead of on every change',
      phase: 'needsYou',
      why: 'planReady',
      at: 'plan',
      text: 'Its plan waits for your yes',
      card: { workedMs: 6 * MINUTE, costUsd: 0.42, threadId: 't-layout' },
      detail: {
        plan: { at: now - 12 * MINUTE, text: PLAN, approved: false },
        description: 'Changing the font size with the slider writes the file about 60 times a second.',
        points: [
          { id: 'pt1', text: 'The file is written at most once a second', agent: null, reviewer: null },
          { id: 'pt2', text: 'Nothing is lost when the app quits', agent: null, reviewer: null }
        ]
      }
    },
    {
      id: 'j-asks',
      title: 'Let people sign in with a passkey',
      phase: 'needsYou',
      why: 'checkAsks',
      at: 'check',
      text: 'Its check runs only when you say so',
      card: {
        threadId: 't-limit',
        workedMs: 31 * MINUTE,
        costUsd: 3.1,
        added: 412,
        removed: 38,
        askedBy: MOSS,
        tags: [
          { kind: 'askedBy', text: 'Asked for by ana-k', warn: false },
          { kind: 'checkInputs', text: 'Changed what the check depends on', warn: true }
        ]
      },
      detail: {
        reasonText:
          'ana-k asked for this job, and the check runs what is in its files on your Mac. Look at the change first.',
        askedBy: MOSS,
        origin: { type: 'issue', key: '#212', url: 'https://github.com/acme/mood-code/issues/212' },
        quote: {
          label: 'Issue #212',
          url: MOSS.url,
          text: 'I would like to sign in without a password. My phone and my laptop both have passkeys.'
        },
        branch: 'job/passkey',
        base: 'main',
        handIn: {
          at: now - 40 * MINUTE,
          summary: 'Passkeys work for sign-in and for a second device. The password stays as a fallback.',
          followUps: [],
          noChange: null,
          outdated: false
        },
        check: {
          state: 'missing',
          command: 'pnpm check',
          at: null,
          code: null,
          timedOut: false,
          durationMs: 0,
          output: '',
          outputTruncated: false,
          inputs: [
            {
              path: 'package.json',
              text: 'It changed the scripts',
              detail: '"postinstall": "node scripts/passkey.mjs"'
            },
            { path: 'vitest.config.ts', text: 'It changed how the tests run', detail: null }
          ],
          asksFor: { by: 'ana-k', tree: 'tree-passkey-1', at: now - 40 * MINUTE }
        }
      }
    },
    {
      id: 'j-csv',
      title: 'Export the usage table as CSV with a separator of your choice',
      phase: 'needsYou',
      why: 'checkFailed',
      at: 'check',
      text: 'The check still fails after 2 fixes',
      warn: true,
      card: {
        workedMs: 52 * MINUTE,
        costUsd: 4.86,
        added: 268,
        removed: 41,
        subThreads: 1,
        threadId: 't-links',
        tags: [{ kind: 'overlap', text: 'Also changes export.ts: Exported dates in the local time zone', warn: false }]
      },
      detail: {
        reasonText: 'The check still fails after 2 fixes. Look at its output, or take the job as it is.',
        description: 'Comma, semicolon and tab. Remember the last one.',
        branch: 'job/csv-separator',
        base: 'main',
        check: {
          state: 'failed',
          command: 'pnpm check',
          at: now - 9 * MINUTE,
          code: 1,
          timedOut: false,
          durationMs: 38_200,
          output: LONG_OUTPUT,
          outputTruncated: true,
          inputs: [],
          asksFor: null
        },
        overlaps: [
          {
            file: 'src/features/export/export.ts',
            jobs: [{ jobId: 'j-dates', title: 'Exported dates in the local time zone' }]
          }
        ]
      }
    },
    {
      id: 'j-conflict',
      title: 'Keep the window size on a second monitor',
      phase: 'needsYou',
      why: 'conflict',
      at: 'review',
      text: 'It conflicts with main in 2 files',
      warn: true,
      card: { workedMs: 24 * MINUTE, costUsd: 2.05, added: 96, removed: 22 },
      detail: {
        reasonText: 'It conflicts with main in 2 files. Its agent can solve that, and then it is checked again.',
        branch: 'job/window-size',
        base: 'main',
        check: passed(now - 3 * HOUR),
        review: reviewed('Clean change, and the two cases with a missing monitor are tested.')
      }
    },
    {
      id: 'j-stopped-merge',
      title: 'Show the branch beside each project',
      phase: 'needsYou',
      why: 'filesChanged',
      at: 'review',
      text: 'Its files changed after you said yes, so it was not merged',
      warn: true,
      card: { workedMs: 17 * MINUTE, costUsd: 1.2, added: 61, removed: 9 },
      detail: {
        reasonText:
          'Its files changed after you said yes, so it was not merged. Look at it again and merge it if it still fits.',
        branch: 'job/project-branch',
        base: 'main',
        check: passed(now - HOUR)
      }
    },
    {
      id: 'j-no-project',
      title: 'Compare the prices of three map services',
      phase: 'needsYou',
      why: 'noProject',
      projectId: null,
      kind: 'research',
      text: 'It has no project to start in'
    },

    // Waiting: queued
    {
      id: 'j-wave1',
      title: 'Remember which folders are open in the file tree',
      phase: 'queued',
      wave: 1,
      text: 'As soon as there is room'
    },
    {
      id: 'j-wave2',
      title: 'Load the changelog only when it is opened',
      phase: 'queued',
      wave: 1,
      kind: 'small',
      text: 'As soon as there is room'
    },
    {
      id: 'j-dates',
      title: 'Exported dates in the local time zone',
      phase: 'queued',
      wave: 2,
      text: 'Waits for wave 1',
      detail: { after: [{ jobId: 'j-csv', title: 'Export the usage table as CSV with a separator of your choice' }] }
    },
    {
      id: 'j-night',
      title: 'Update every dependency that has a security note',
      phase: 'queued',
      text: 'Starts tonight at 22:00',
      card: { tags: [{ kind: 'mayAsk', text: 'Its agent may stop to ask', warn: false }] },
      detail: { startAt: new Date(now).setHours(22, 0, 0, 0) }
    },
    {
      id: 'j-paused',
      title: 'Search inside the settings',
      phase: 'paused',
      at: 'build',
      text: 'Paused by you',
      card: { workedMs: 11 * MINUTE, costUsd: 0.88, added: 34, removed: 2 }
    },

    // Implementing
    {
      id: 'j-run1',
      title: 'Move the terminal’s scrollback to disk so a long session does not fill the memory',
      phase: 'implementing',
      at: 'build',
      card: {
        note: 'Reading how the ring buffer is filled',
        workedMs: 14 * MINUTE,
        costUsd: 1.44,
        added: 187,
        removed: 63,
        subThreads: 2,
        threadId: 't-branch'
      },
      detail: { branch: 'job/scrollback', base: 'main', description: 'Keep the last 5,000 lines in memory.' }
    },
    {
      id: 'j-run2',
      title: 'Totals per customer in the ledger',
      phase: 'implementing',
      at: 'review',
      projectId: 'p-ledger',
      card: {
        note: 'A review runs',
        workedMs: 22 * MINUTE,
        costUsd: 2.31,
        added: 143,
        removed: 12,
        askedBy: MOSS,
        tags: [{ kind: 'askedBy', text: 'Asked for by ana-k', warn: false }]
      },
      detail: {
        askedBy: { ...MOSS, url: null },
        review: { ...reviewed(''), running: true, state: 'missing' },
        check: passed(now - 4 * MINUTE)
      }
    },

    // Done: to review
    {
      id: 'j-ready1',
      title: 'Warn before a project is closed while an agent still works in it',
      phase: 'toReview',
      card: { workedMs: 28 * MINUTE, costUsd: 2.64, added: 118, removed: 17, threadId: 't-signing' },
      detail: {
        description: 'Ask once, name the threads that would stop, and let me close it anyway.',
        branch: 'job/close-warning',
        base: 'main',
        handIn: {
          at: now - 2 * HOUR,
          summary: 'Closing a project now asks when a thread in it is running. It names up to three of them.',
          followUps: [
            'Ask the same question when the whole app is closed',
            'Say how long each thread has been running',
            'Offer to move a running thread to another project'
          ],
          noChange: null,
          outdated: false
        },
        points: [
          {
            id: 'pt1',
            text: 'It asks only when something runs',
            agent: { met: true, proof: 'close-project.test.ts covers an idle and a running thread.' },
            reviewer: { met: true, proof: 'I ran both cases.' }
          },
          {
            id: 'pt2',
            text: 'The question names the threads',
            agent: { met: true, proof: 'Screenshot in the thread, and a snapshot test.' },
            reviewer: { met: false, proof: 'With more than three threads it says “and others” without a number.' }
          }
        ],
        check: passed(now - 2 * HOUR),
        review: {
          ...reviewed('It does what the job says. One small thing about the wording, nothing serious.'),
          findings: [
            {
              serious: false,
              file: 'src/features/projects/close-project.tsx',
              line: 48,
              text: 'The dialog can open twice when the shortcut is held down.'
            },
            {
              serious: false,
              file: 'src/features/projects/close-project.tsx',
              line: 71,
              text: '“and others” could say how many.'
            }
          ]
        },
        timeline: [
          { at: now - 5 * HOUR, text: 'Added to Pending' },
          { at: now - 4 * HOUR, text: 'Started in a worktree of its own' },
          { at: now - 2 * HOUR, text: 'Handed in' },
          { at: now - 2 * HOUR + 3 * MINUTE, text: 'The check passed' }
        ]
      }
    },
    {
      id: 'j-ready2',
      title: 'Smaller download: leave the unused fonts out',
      phase: 'toReview',
      kind: 'small',
      card: { workedMs: 7 * MINUTE, costUsd: 0.31, added: 4, removed: 88 },
      detail: { branch: 'job/fonts', base: 'main', check: passed(now - 5 * HOUR) }
    },
    {
      id: 'j-report',
      title: 'Which local model fits the commit messages?',
      phase: 'toReview',
      kind: 'research',
      report: REPORT,
      card: { workedMs: 19 * MINUTE, costUsd: 0.97, tags: [{ kind: 'report', text: 'Report', warn: false }] },
      detail: {
        handIn: {
          at: now - 2 * HOUR,
          summary: 'Qwen 2.5 Coder 7B fits best. The report has the numbers for all three.',
          followUps: ['Offer the local model in the commit settings'],
          noChange: 'it was asked to read and report',
          outdated: false
        }
      }
    },
    {
      id: 'j-merging',
      title: 'Faster start: read the threads after the window shows',
      phase: 'merging',
      card: { workedMs: 41 * MINUTE, costUsd: 3.72, added: 230, removed: 104 },
      text: 'Merging into main, then checking the result',
      detail: { branch: 'job/faster-start', base: 'main', check: passed(now - 6 * HOUR) }
    }
  ]
  const finished = Array.from({ length: 300 }, (_, index): Seed => {
    const title = FINISHED_TITLES[index % FINISHED_TITLES.length] ?? 'Finished job'
    return {
      id: `j-done-${index}`,
      title: index < FINISHED_TITLES.length ? title : `${title} (${Math.floor(index / FINISHED_TITLES.length) + 1})`,
      phase: 'finished',
      projectId: index % 4 === 3 ? 'p-ledger' : 'p-mood',
      kind: index % 3 === 0 ? 'small' : 'code',
      text:
        index % 7 === 5
          ? 'Not needed'
          : `Merged into main ${index === 0 ? 'today' : `${Math.ceil((index + 1) / 3)} days ago`}`,
      card: {
        workedMs: ((index * 7) % 50) * MINUTE + MINUTE,
        costUsd: ((index * 13) % 400) / 100 + 0.12,
        added: (index * 17) % 300,
        removed: (index * 5) % 90
      }
    }
  })
  return [...seeds, ...finished].map((seed) => mockJob(seed, now))
}

const FINISHED_TITLES = [
  'Copy a message with one click',
  'Remember the last commit message',
  'Fix the double scrollbar in the file tree',
  'Shorter names in the branch menu',
  'Undo for a closed terminal',
  'Show the exit code when a command fails',
  'Group the settings of each agent',
  'Do not wake the Mac for a finished thread'
]

function passed(at: number): NonNullable<JobDetail['check']> {
  return {
    state: 'passed',
    command: 'pnpm check',
    at,
    code: 0,
    timedOut: false,
    durationMs: 41_300,
    output: '> vitest run\n\n Test Files  181 passed (181)\n      Tests  904 passed (904)\n   Duration  41.30s',
    outputTruncated: false,
    inputs: [],
    asksFor: null
  }
}

function reviewed(summary: string): NonNullable<JobDetail['review']> {
  return { state: 'passed', running: false, by: 'Codex, GPT-5.6', summary, findings: [], threadId: null }
}
