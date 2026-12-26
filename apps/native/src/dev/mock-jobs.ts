import type {
  ChangedFileView,
  ChatItemView,
  Command,
  CommandResult,
  Event,
  JobAct,
  JobBoardState,
  JobCard,
  JobDetail,
  JobLook,
  JobLookAction,
  JobProject,
  JobProof,
  JobsMergeLook,
  ProtocolError,
  ThreadSummary
} from '@mood-code/protocol'

import { type MockJob, mockJob, place, seedJobs } from '@/dev/mock-job-data'

type Answer = { result: CommandResult } | { error: ProtocolError }

type JobCommand = Extract<
  Command,
  {
    type:
      | 'getJobBoard'
      | 'listFinishedJobs'
      | 'searchJobs'
      | 'getJob'
      | 'getJobReport'
      | 'getJobChanges'
      | 'getJobChangePatch'
      | 'getJobOptions'
      | 'readJobList'
      | 'addJobs'
      | 'addJobFromThread'
      | 'addJobFollowUps'
      | 'copyJob'
      | 'editJob'
      | 'getJobWhen'
      | 'queueJob'
      | 'previewJob'
      | 'actOnJob'
      | 'undoJobMove'
      | 'previewJobsMerge'
      | 'mergeJobs'
      | 'cancelJobsMerge'
      | 'undoJobsMerge'
      | 'keepJobsMerge'
      | 'setJobFactory'
      | 'dismissJobsAway'
  }
>

type Host = {
  threads: Map<string, ThreadSummary>
  broadcast: (event: Event) => void
  transcript: (threadId: string) => ChatItemView[]
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const FINISHED_ON_BOARD = 30
const UNDO_MS = 10_000

const FILES: ChangedFileView[] = [
  { path: 'src/features/projects/close-project.tsx', change: 'modified', added: 71, removed: 12, binary: false },
  { path: 'src/features/projects/close-project.test.ts', change: 'added', added: 38, removed: 0, binary: false },
  { path: 'src/features/projects/labels.ts', change: 'modified', added: 9, removed: 5, binary: false },
  { path: 'docs/images/close-dialog.png', change: 'added', added: null, removed: null, binary: true }
]

const PATCH = `@@ -40,7 +40,14 @@ export function CloseProject({ project }: Props) {
   const threads = useThreadsOf(project.id)
-  const close = () => closeProject(project.id)
+  const running = threads.filter((thread) => thread.status === 'running')
+  const close = () => {
+    if (running.length > 0) return setAsking(true)
+    closeProject(project.id)
+  }
 
   return (
     <>
@@ -66,3 +73,9 @@ export function CloseProject({ project }: Props) {
       <CloseButton onClick={close} />
+      <AskDialog
+        open={isAsking}
+        title={t\`Close “\${project.name}”?\`}
+        text={runningText(running)}
+        onConfirm={() => closeProject(project.id)}
+      />
     </>
   )`

const refuse = (message: string): Answer => ({ error: { code: 'invalidState', message, retryable: false } })
const GONE: Answer = { error: { code: 'notFound', message: 'That job is no longer on the board.', retryable: false } }
const MOVED = 'The job has moved on, so that is not possible now.'

const clock = (at: number) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export function createMockJobs(host: Host) {
  const jobs = new Map<string, MockJob>()
  const start = Date.now()
  for (const job of seedJobs(start)) jobs.set(job.card.id, job)

  const factory = { paused: false, total: 3, perProject: 2 }
  const undos = new Map<string, { job: MockJob; until: number }>()
  const asked = new Set<string>()
  const answers = new Map<string, Answer>()
  const looks = new Map<string, string>()
  let hasAway = true
  let lastMerge: JobProject['lastMerge'] = {
    commit: '4fd21c9',
    target: 'main',
    at: start - 50 * MINUTE,
    jobs: [
      { jobId: 'j-done-0', title: 'Copy a message with one click' },
      { jobId: 'j-done-1', title: 'Remember the last commit message' }
    ],
    undoing: false,
    problem: null
  }
  let landing: JobProject['landingBranches'] = [
    { branch: 'jobs/last-night', base: 'main', jobs: 4, merging: false, problem: null }
  ]
  let ids = 0
  const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++ids}`

  const cards = () => [...jobs.values()].map((job) => job.card)
  const inGroup = (group: JobCard['group']) => cards().filter((card) => card.group === group)
  const ready = (projectId: string) =>
    [...jobs.values()].filter(
      ({ phase, card }) => phase === 'toReview' && card.projectId === projectId && card.added + card.removed > 0
    )

  const project = (projectId: string, patch: Partial<JobProject>): JobProject => {
    const merging = [...jobs.values()].find(({ phase, card }) => phase === 'merging' && card.projectId === projectId)
    const count = ready(projectId).length
    return {
      projectId,
      mode: 'ask',
      modeLabel: 'You merge',
      hasCheck: true,
      review: true,
      sharesFolder: false,
      ready: count,
      canMergeAll: count > 0,
      merging: merging ? { jobId: merging.card.id, title: merging.card.title } : null,
      landingBranches: [],
      lastMerge: null,
      ...patch
    }
  }

  const state = (): JobBoardState => {
    const all = cards()
    const running = all.filter((card) => card.column === 'implementing').length
    const next = all.find((card) => card.group === 'wave')
    const inColumn = (column: JobCard['column']) => all.filter((card) => card.column === column).length
    return {
      factory: {
        ...factory,
        running,
        limitMax: 12,
        state: factory.paused ? 'paused' : next ? 'full' : 'empty',
        text: factory.paused
          ? 'Nothing new starts until you turn it on.'
          : next
            ? `The next job starts when one of ${factory.total} ends.`
            : 'Nothing is waiting to start.'
      },
      counts: {
        pending: inColumn('pending'),
        waiting: inColumn('waiting'),
        implementing: running,
        needsYou: inGroup('needsYou').length,
        toReview: inGroup('toReview').length,
        finished: inGroup('finished').length
      },
      projects: [
        project('p-mood', { landingBranches: landing, lastMerge }),
        project('p-ledger', { mode: 'collect', modeLabel: 'Collected on a landing branch', review: false })
      ],
      away: hasAway
        ? {
            from: start - 9 * HOUR,
            readyText: '3 jobs are ready to look at.',
            needsYouText: '6 jobs need you.',
            spentText: 'They worked 3 hours and cost $14.20.',
            ready: [
              {
                jobId: 'j-ready1',
                title: 'Warn before a project is closed while an agent still works in it',
                text: 'The check passed'
              },
              { jobId: 'j-report', title: 'Which local model fits the commit messages?', text: 'Report' }
            ],
            needsYou: [
              {
                jobId: 'j-plan',
                title: 'Write the settings file once instead of on every change',
                text: 'Its plan waits for your yes'
              },
              {
                jobId: 'j-csv',
                title: 'Export the usage table as CSV with a separator of your choice',
                text: 'The check still fails after 2 fixes'
              }
            ],
            merged: [],
            added: 1,
            next: { type: 'job', jobId: 'j-plan', title: 'Write the settings file once instead of on every change' }
          }
        : null
    }
  }

  const announce = (changed: readonly string[], removed: string[] = []) => {
    const next = changed.flatMap((id) => jobs.get(id)?.card ?? [])
    setTimeout(() => {
      host.broadcast({ type: 'jobsChanged', cards: next, removed, state: state() })
      for (const jobId of changed) if (asked.has(jobId)) host.broadcast({ type: 'jobChanged', jobId })
    })
  }

  const put = (job: MockJob, text?: string) => {
    const timeline = text === undefined ? job.detail.timeline : [...job.detail.timeline, { at: Date.now(), text }]
    jobs.set(job.card.id, { ...job, detail: { ...job.detail, timeline } })
    announce([job.card.id])
  }

  const later = (jobId: string, ms: number, change: (job: MockJob) => void) =>
    setTimeout(() => {
      const job = jobs.get(jobId)
      if (job) change(job)
    }, ms)

  const canUndo = (job: MockJob) => {
    const undoId = nextId('undo')
    undos.set(undoId, { job, until: Date.now() + UNDO_MS })
    return undoId
  }

  const proofOf = ({ card, detail }: MockJob): JobProof => {
    const { check, review } = detail
    return {
      commit: `${card.id}-snapshot`,
      check: check?.state ?? 'missing',
      checkText:
        check?.state === 'passed'
          ? 'The check passed: pnpm check'
          : check?.state === 'failed'
            ? 'The check failed: pnpm check'
            : 'No check has run',
      review: review?.state ?? 'missing',
      reviewText: review?.state === 'passed' ? `${review.by} found nothing serious` : 'Nobody reviewed it',
      files: FILES.length,
      added: card.added,
      removed: card.removed
    }
  }

  const lossOf = ({ card, detail }: MockJob) =>
    detail.branch === null
      ? null
      : {
          branch: detail.branch,
          uncommitted: 3,
          ignored: 2,
          ignoredAtLeast: false,
          commits: [
            {
              commit: 'a91be20c',
              summary: 'feat: ask before a project is closed',
              author: 'you',
              at: start - 3 * HOUR
            },
            { commit: '77d0f3e1', summary: 'test: an idle and a running thread', author: 'you', at: start - 2 * HOUR }
          ],
          commitCount: card.added > 200 ? 9 : 2,
          sharers: []
        }

  const lossText = 'Its worktree has 3 uncommitted files. 2 commits are only on its branch.'

  const describe = (job: MockJob, action: JobLookAction): Omit<JobLook, 'jobId'> => {
    const { card, detail, why, phase } = job
    const { title } = card
    // The first look at this one is old by the time it is answered.
    const target = 'main'
    const seen = looks.get(`${card.id}:${action}`)
    const isSecond = seen !== undefined
    const id = `${card.id}:${action}:${phase}:${why ?? ''}${card.id === 'j-ready1' && action === 'merge' ? (isSecond ? ':2' : ':1') : ''}`
    looks.set(`${card.id}:${action}`, id)
    const plain = (text: string) => ({ text, warn: false })
    const warn = (text: string) => ({ text, warn: true })
    switch (action) {
      case 'start': {
        const { askedBy, textBy } = detail
        return {
          id,
          title: `Start “${title}”?`,
          lines: [
            ...(askedBy
              ? [
                  plain(
                    'ana-k asked for this job. Started for them, its agent may use at most “Supervised”. As your own job it gets your access.'
                  )
                ]
              : []),
            ...(card.group === 'wave' ? [warn('3 jobs already run, which is as many as you allow at once.')] : []),
            ...(textBy ? [plain(`The text of this job is by ${textBy}. Read it before you start it.`)] : [])
          ],
          facts: { action: 'start', canStart: true, canStartAsMine: askedBy !== null, askedBy, textBy }
        }
      }
      case 'stop': {
        const loss = lossOf(job)
        return {
          id,
          title: `Stop “${title}”?`,
          lines: [
            plain('Its agent and its sub-threads stop, and the job goes back to Pending.'),
            plain(loss ? lossText : 'It has no worktree of its own, so what it changed stays in the folder.')
          ],
          facts: {
            action: 'stop',
            loss,
            worktreeText: loss
              ? 'Deletes the worktree and those 3 files for good. Commits stay on their branch.'
              : null,
            branchText: loss
              ? `Also deletes the branch ${loss.branch} and its 2 commits, which are nowhere else.`
              : null
          }
        }
      }
      case 'takeAsIs':
        return {
          id,
          title: `Take “${title}” as it is?`,
          lines: [plain('It goes to To review and holds back nothing any more. Nothing is merged.')],
          facts: { action: 'takeAsIs', proof: proofOf(job) }
        }
      case 'finish': {
        const loss = lossOf(job)
        return {
          id,
          title: loss ? `Finish “${title}” without merging it?` : `Finish “${title}”?`,
          lines: loss
            ? [
                plain(`2 commits are only on the branch ${loss.branch}, and stay there.`),
                plain('3 files in its worktree are not committed.'),
                plain('Its thread is settled. A worktree with nothing to lose goes as your settings say.')
              ]
            : [],
          facts: {
            action: 'finish',
            proof: proofOf(job),
            merged: false,
            loss,
            deleteWorkText: loss
              ? 'Deletes the worktree, those 3 files and the branch with its commits for good.'
              : null
          }
        }
      }
      case 'throwAway':
        return {
          id,
          title: `Throw away the work of “${title}”?`,
          lines: [
            plain(lossText),
            warn('2 files git ignores are in it. Files git ignores are on no branch.'),
            plain('The job goes to Finished as not needed. Its thread stays.')
          ],
          facts: { action: 'throwAway', loss: lossOf(job), canThrowAway: true }
        }
      case 'merge': {
        const isConflict = why === 'conflict'
        return {
          id,
          title: `Merge into ${target}?`,
          lines: [
            ...(isConflict ? [warn('It conflicts with main in 2 files, so it cannot go in as it is.')] : []),
            plain(
              isSecond
                ? 'main has 4 newer commits. Mood Code takes them in first and checks the result again, which takes a while.'
                : 'main has 1 newer commit. Mood Code takes it in first and checks the result again, which takes a while.'
            ),
            ...(detail.review === null ? [warn('Nobody reviewed it. Its recipe does not ask for it.')] : []),
            plain('This stays on your Mac. Nothing is pushed.')
          ],
          facts: {
            action: 'merge',
            proof: proofOf(job),
            target,
            targetCommit: isSecond ? 'bb12' : 'aa01',
            asIs: false,
            canMerge: !isConflict,
            canLetAgentMerge: isConflict,
            commits: 2,
            behind: isSecond ? 4 : 1,
            uncommitted: 0,
            conflicts: isConflict ? ['src-tauri/src/window/placement.rs', 'src/features/window/size-store.ts'] : []
          }
        }
      }
      case 'delete':
        return {
          id,
          title: `Delete “${title}”?`,
          lines: detail.report
            ? [plain('Its report is deleted with it, for good. Save it to the project first if you want to keep it.')]
            : [],
          facts: { action: 'delete', reportChars: detail.report?.chars ?? null, waiting: [] }
        }
    }
  }

  const lookAt = (job: MockJob, action: JobLookAction): JobLook => ({ ...describe(job, action), jobId: job.card.id })

  const run = (job: MockJob, note: string) => {
    const placed = place({ ...job, card: { ...job.card, note } }, 'implementing')
    put(placed, 'Started')
  }

  const mergeSoon = (jobId: string) => {
    later(jobId, 6000, (job) => {
      if (job.phase !== 'merging') return
      put({ ...place(job, 'finished', { text: 'Merged into main just now' }) }, 'Merged into main')
      lastMerge = {
        commit: nextId('commit'),
        target: 'main',
        at: Date.now(),
        jobs: [{ jobId, title: job.card.title }],
        undoing: false,
        problem: null
      }
      announce([])
    })
  }

  const act = (job: MockJob, command: JobAct): Answer => {
    const { card, detail } = job
    const { id } = card
    const kind = command.type === 'startAsMine' ? 'start' : command.type
    if (!card.actions.includes(kind)) return refuse(MOVED)
    const done = (undoId: string | null = null): Answer => ({
      result: { type: 'actOnJob', done: true, look: null, undoId }
    })
    if ('lookId' in command && command.lookId !== undefined) {
      const action =
        command.type === 'startAsMine' ? 'start' : command.type === 'letAgentMerge' ? 'merge' : command.type
      const look = lookAt(job, action)
      if (look.id !== command.lookId) return { result: { type: 'actOnJob', done: false, look, undoId: null } }
    }
    switch (command.type) {
      case 'start': {
        const needsLook = detail.askedBy !== null || detail.textBy !== null || card.group === 'wave'
        if (needsLook && command.lookId === undefined)
          return { result: { type: 'actOnJob', done: false, look: lookAt(job, 'start'), undoId: null } }
        run(job, 'Reading the project')
        return done(canUndo(job))
      }
      case 'startAsMine':
        run(
          {
            ...job,
            card: { ...card, askedBy: undefined, tags: card.tags.filter((tag) => tag.kind !== 'askedBy') },
            detail: { ...detail, askedBy: null }
          },
          'Reading the project'
        )
        return done()
      case 'unqueue':
        put(place(job, 'pending'), 'Taken off the queue')
        return done(canUndo(job))
      case 'goOnWithout':
        put(place(job, 'queued', { wave: 1, text: 'As soon as there is room' }))
        return done(canUndo(job))
      case 'pause':
        put(place(job, 'paused', { text: 'Paused by you' }), 'Paused')
        return done(canUndo(job))
      case 'stop':
        put({ ...place(job, 'pending'), detail: { ...detail, reasonText: null, plan: null } }, 'Stopped')
        return done()
      case 'handIn':
        put({ ...job, card: { ...card, note: 'Writing down what it has' } })
        later(id, 5000, (current) => put(place(current, 'toReview'), 'Handed in'))
        return done()
      case 'stopForReview':
        put(place(job, 'toReview'), 'Stopped for a review')
        return done()
      case 'answerPlan':
        if (command.at !== detail.plan?.at) return refuse('There is a newer plan. Read it first.')
        run(
          { ...job, detail: { ...detail, plan: { ...detail.plan, approved: command.approve } } },
          command.approve ? 'Works on its plan' : 'Writes another plan'
        )
        return done()
      case 'allowCheck':
        if (command.tree !== detail.check?.asksFor?.tree || command.at !== detail.check.asksFor.at)
          return refuse('Its files changed since you looked. Look at them again.')
        run(
          { ...job, detail: { ...detail, check: detail.check && { ...detail.check, asksFor: null } } },
          'Running the check'
        )
        later(id, 5000, (current) => put(place(current, 'toReview'), 'The check passed'))
        return done()
      case 'checkAgain':
        run(job, 'Running the check')
        later(id, 5000, (current) =>
          put({
            ...place(current, 'needsYou', {
              why: 'checkFailed',
              text: 'The check still fails after 2 fixes',
              warn: true
            })
          })
        )
        return done()
      case 'takeAsIs':
        put(place(job, 'toReview', { text: 'Taken as it is, although the check failed', warn: true }), 'Taken as it is')
        return done()
      case 'askChanges':
        run(job, 'Reads what you asked for')
        return done()
      case 'merge':
        put(place(job, 'merging', { text: 'Merging into main, then checking the result' }), 'Merging')
        mergeSoon(id)
        return done()
      case 'letAgentMerge':
        run(job, 'Solves the conflict with main')
        return done()
      case 'cancelMerge':
        put(place(job, 'toReview'), 'Merge called off')
        return done()
      case 'finish':
        put(place(job, 'finished', { text: 'Finished without a merge' }), 'Finished')
        return done(command.deleteWork ? null : canUndo(job))
      case 'close':
        put(place(job, 'finished', { text: command.how === 'notNeeded' ? 'Not needed' : 'Done another way' }), 'Closed')
        return done(canUndo(job))
      case 'throwAway':
        put(place(job, 'finished', { text: 'Not needed' }), 'Its work was thrown away')
        return done()
      case 'delete':
        if (detail.report && command.lookId === undefined)
          return { result: { type: 'actOnJob', done: false, look: lookAt(job, 'delete'), undoId: null } }
        jobs.delete(id)
        announce([], [id])
        return done()
    }
  }

  const mergeLook = (projectId: string, branch: string | undefined): JobsMergeLook => {
    if (branch !== undefined)
      return {
        id: `merge:${projectId}:${branch}`,
        projectId,
        branch,
        title: 'Merge the landing branch into main?',
        lines: [
          {
            text: 'main has 2 newer commits. Mood Code takes them in first and checks the result again, which takes a while.',
            warn: false
          },
          { text: 'This stays on your Mac. Nothing is pushed.', warn: false }
        ],
        going: cards()
          .filter((card) => card.group === 'finished' && card.projectId === projectId)
          .slice(2, 6)
          .map(({ id, title }) => ({ jobId: id, title, commit: '9c0d1e2f', text: null })),
        left: [],
        asIs: false,
        canMerge: true
      }
    const going = ready(projectId)
    return {
      id: `merge:${projectId}:${going.map(({ card }) => card.id).join('+')}`,
      projectId,
      branch: null,
      title: going.length === 1 ? 'Merge 1 job into main?' : `Merge ${going.length} jobs into main, one by one?`,
      lines: [
        {
          text: 'Each one is checked again when the one before it changed something. It stops at the first problem, and you can undo all of it until you push.',
          warn: false
        }
      ],
      going: going.map(({ card, detail }) => ({
        jobId: card.id,
        title: card.title,
        commit: '3b7e9a10',
        text: detail.review === null ? 'Nobody reviewed it' : null
      })),
      left: inGroup('needsYou')
        .filter((card) => card.projectId === projectId && card.added > 0)
        .map(({ id, title, reason }) => ({ jobId: id, title, commit: null, text: reason?.text ?? null })),
      asIs: false,
      canMerge: going.length > 0
    }
  }

  const add = (seed: Omit<Parameters<typeof mockJob>[0], 'id' | 'phase'>) => {
    const id = nextId('j')
    jobs.set(id, mockJob({ ...seed, id, phase: 'pending' }, Date.now()))
    announce([id])
    return id
  }

  const detailOf = (job: MockJob): JobDetail => ({ ...job.detail, card: job.card })

  const detailFor = (jobId: string) => {
    const job = jobs.get(jobId)
    if (job) asked.add(jobId)
    return job
  }

  const reply = (command: JobCommand): Answer => {
    switch (command.type) {
      case 'getJobBoard': {
        const all = cards()
        const finished = all.filter((card) => card.group === 'finished').slice(0, FINISHED_ON_BOARD)
        return {
          result: {
            type: 'getJobBoard',
            state: state(),
            cards: [...all.filter((card) => card.group !== 'finished'), ...finished],
            omitted: 0
          }
        }
      }
      case 'listFinishedJobs': {
        const { offset, limit = 50, projectId } = command
        const all = inGroup('finished').filter((card) => projectId === undefined || card.projectId === projectId)
        return {
          result: {
            type: 'listFinishedJobs',
            cards: all.slice(offset, offset + limit),
            hasMore: all.length > offset + limit
          }
        }
      }
      case 'searchJobs': {
        const query = command.text.toLowerCase()
        const found = [...jobs.values()].filter(
          ({ card, detail }) =>
            (command.projectId === undefined || card.projectId === command.projectId) &&
            `${card.title}\n${detail.description}\n${detail.quote?.text ?? ''}`.toLowerCase().includes(query)
        )
        return {
          result: { type: 'searchJobs', cards: found.slice(0, 50).map((job) => job.card), hasMore: found.length > 50 }
        }
      }
      case 'getJob': {
        const job = detailFor(command.jobId)
        return job ? { result: { type: 'getJob', job: detailOf(job) } } : GONE
      }
      case 'getJobReport': {
        const job = jobs.get(command.jobId)
        if (!job) return GONE
        return { result: { type: 'getJobReport', text: job.report ?? '', truncated: false } }
      }
      case 'getJobChanges': {
        const job = jobs.get(command.jobId)
        if (!job) return GONE
        const { added, removed } = job.card
        const many =
          added > 200
            ? Array.from({ length: 11 }, (_, index): ChangedFileView => ({
                path: `src/features/export/part-${index + 1}.ts`,
                change: 'modified',
                added: 12,
                removed: 3,
                binary: false
              }))
            : []
        const files = [...FILES, ...many]
        return {
          result: {
            type: 'getJobChanges',
            changes: {
              files,
              total: files.length,
              added,
              removed,
              omitted: 0,
              tooLarge: 0,
              live: job.phase === 'implementing'
            },
            commits: lossOf(job)?.commits ?? [],
            commit: `${command.jobId}-snapshot`
          }
        }
      }
      case 'getJobChangePatch': {
        const file = FILES.find((candidate) => candidate.path === command.path)
        const isBinary = file?.binary === true
        return {
          result: {
            type: 'getJobChangePatch',
            path: command.path,
            patch: isBinary ? null : PATCH,
            binary: isBinary,
            truncated: false
          }
        }
      }
      case 'getJobOptions':
        return {
          result: {
            type: 'getJobOptions',
            projectId: 'p-mood',
            recipes: [
              { id: 'read', label: 'Read and report', hint: 'Its agent changes nothing and writes a report.' },
              { id: 'quick', label: 'Build and check', hint: 'Your check runs, and nobody reviews the change.' },
              { id: 'full', label: 'Plan, build, check, review', hint: 'It waits for your yes to its plan.' }
            ],
            kinds: [
              { kind: 'research', label: 'Research', hint: 'Its agent only reads and hands in a report.' },
              {
                kind: 'small',
                label: 'Small change',
                hint: 'Its agent works in a worktree. Mood Code runs your check, and nobody reviews the change.'
              },
              { kind: 'code', label: 'Code change', hint: 'Its agent plans first, and another one reviews the change.' }
            ]
          }
        }
      case 'readJobList': {
        const lines = command.text.split('\n').map((line) => line.trim())
        const found = lines
          .filter((line) => /^([-*•]|\d+[.)])\s+/.test(line))
          .map((line) => ({ title: line.replace(/^([-*•]|\d+[.)])\s+/, ''), description: '', doneWhen: [] }))
        return { result: { type: 'readJobList', jobs: found } }
      }
      case 'addJobs': {
        const jobIds = command.jobs.map(
          ({ title, description = '', projectId = null, kind, doneWhen = [], images = [] }) =>
            add({
              title,
              projectId,
              ...(kind && { kind }),
              detail: {
                description,
                imageCount: images.length,
                points: doneWhen.map((text, index) => ({ id: `pt${index}`, text, agent: null, reviewer: null }))
              }
            })
        )
        return { result: { type: 'addJobs', jobIds } }
      }
      case 'addJobFromThread': {
        const thread = host.threads.get(command.threadId)
        if (!thread) return refuse('That thread is gone.')
        const existing = cards().find((card) => card.threadId === command.threadId)
        const first = host.transcript(command.threadId).find((item) => item.kind === 'user')
        const jobId =
          existing?.id ??
          add({
            title: thread.title,
            projectId: thread.projectId,
            card: { threadId: thread.id },
            detail: {
              description: first?.kind === 'user' ? first.text : '',
              origin: { type: 'thread', threadId: thread.id, title: thread.title }
            }
          })
        return { result: { type: 'addJobFromThread', jobId } }
      }
      case 'addJobFollowUps': {
        const job = jobs.get(command.jobId)
        if (!job) return GONE
        if (job.detail.handIn?.at !== command.at) return refuse('It handed in again. Look at its new follow-ups.')
        const { handIn } = job.detail
        const addedFollowUps = [...(handIn.addedFollowUps ?? []), ...command.picks]
        jobs.set(job.card.id, { ...job, detail: { ...job.detail, handIn: { ...handIn, addedFollowUps } } })
        const jobIds = command.picks.flatMap((pick) => {
          const title = job.detail.handIn?.followUps[pick]
          const origin = { type: 'job' as const, jobId: job.card.id, title: job.card.title }
          return title === undefined ? [] : [add({ title, projectId: job.card.projectId, detail: { origin } })]
        })
        return { result: { type: 'addJobFollowUps', jobIds } }
      }
      case 'copyJob': {
        const job = jobs.get(command.jobId)
        if (!job) return GONE
        const { title, projectId, kind } = job.card
        const { description, points } = job.detail
        const jobId = add({
          title,
          projectId,
          kind,
          detail: { description, points: points.map((point) => ({ ...point, agent: null, reviewer: null })) }
        })
        return { result: { type: 'copyJob', jobId } }
      }
      case 'editJob': {
        const job = jobs.get(command.jobId)
        if (!job) return GONE
        const { title, description, projectId, points, review, choice, usualChoice } = command.edit
        const hasProjectNow = job.why === 'noProject' && projectId !== undefined
        const moved = hasProjectNow ? place(job, 'pending') : job
        put({
          ...moved,
          card: { ...moved.card, ...(title !== undefined && { title }), ...(projectId !== undefined && { projectId }) },
          detail: {
            ...moved.detail,
            ...(description !== undefined && { description }),
            ...(review !== undefined && { reviewWanted: review }),
            ...(choice !== undefined && { choice }),
            ...(usualChoice && { choice: null }),
            ...(points && {
              points: points.map(({ id, text }) => {
                const before = job.detail.points.find((point) => point.id === id)
                return before ? { ...before, text } : { id: nextId('pt'), text, agent: null, reviewer: null }
              })
            })
          }
        })
        return { result: { type: 'editJob' } }
      }
      case 'getJobWhen': {
        const job = jobs.get(command.jobId)
        if (!job) return GONE
        const now = Date.now()
        const evening = new Date(now).setHours(22, 0, 0, 0)
        const morning = new Date(now).setHours(9, 0, 0, 0)
        const ofWave = (wave: number) => cards().filter((card) => card.wave === wave).length
        const mayAsk = job.card.tags.some((tag) => tag.kind === 'mayAsk') || job.card.id === 'j-shortcut'
        return {
          result: {
            type: 'getJobWhen',
            when: {
              wave: 1,
              nextWave: 2,
              waves: [
                { wave: 1, jobs: ofWave(1), ahead: 0, new: false },
                { wave: 2, jobs: ofWave(2), ahead: ofWave(1), new: false },
                { wave: 3, jobs: 0, ahead: ofWave(1) + ofWave(2), new: true }
              ],
              wavesNeedMerge: true,
              after: job.detail.after.map((other) => other.jobId),
              startAt: job.detail.startAt,
              evening: evening > now ? evening : evening + 24 * HOUR,
              morning: morning > now ? morning : morning + 24 * HOUR,
              mayAsk,
              canRunOnAuto: mayAsk && job.detail.askedBy === null
            }
          }
        }
      }
      case 'queueJob': {
        const job = jobs.get(command.jobId)
        if (!job) return GONE
        if (!job.card.actions.includes('queue') && !job.card.actions.includes('when')) return refuse(MOVED)
        const { when } = command
        const undoId = canUndo(job)
        const names = when.type === 'after' ? when.jobIds.flatMap((id) => jobs.get(id)?.card ?? []) : []
        const after = names.map(({ id, title }) => ({ jobId: id, title }))
        const startAt = when.type === 'at' ? when.at : null
        const text =
          when.type === 'at'
            ? `Starts at ${clock(when.at)}`
            : when.type === 'after'
              ? `Waits for “${names[0]?.title ?? ''}”`
              : when.type === 'wave' && when.wave > 1
                ? `Waits for wave ${when.wave - 1}`
                : 'As soon as there is room'
        const wave = when.type === 'at' ? null : when.type === 'wave' ? when.wave : 1
        const placed = place(job, 'queued', { wave, text })
        put({ ...placed, detail: { ...placed.detail, after, startAt } }, 'Queued')
        return { result: { type: 'queueJob', undoId } }
      }
      case 'previewJob': {
        const job = jobs.get(command.jobId)
        return job ? { result: { type: 'previewJob', look: lookAt(job, command.action) } } : GONE
      }
      case 'actOnJob': {
        const job = jobs.get(command.jobId)
        return job ? act(job, command.act) : GONE
      }
      case 'undoJobMove': {
        const move = undos.get(command.undoId)
        undos.delete(command.undoId)
        if (!move || move.until < Date.now()) return refuse('That can no longer be undone.')
        put(move.job)
        return { result: { type: 'undoJobMove' } }
      }
      case 'previewJobsMerge':
        return { result: { type: 'previewJobsMerge', look: mergeLook(command.projectId, command.branch) } }
      case 'mergeJobs': {
        const look = mergeLook(command.projectId, command.branch)
        if (look.id !== command.lookId) return { result: { type: 'mergeJobs', done: false, look } }
        if (command.branch === undefined) {
          for (const { jobId } of look.going) {
            const job = jobs.get(jobId)
            if (job) put(place(job, 'merging', { text: 'Merging into main, then checking the result' }))
            mergeSoon(jobId)
          }
        } else {
          landing = landing.map((one) => ({ ...one, merging: true }))
          announce([])
        }
        return { result: { type: 'mergeJobs', done: true, look: null } }
      }
      case 'cancelJobsMerge':
        landing = landing.map((one) => ({ ...one, merging: false }))
        announce([])
        return { result: { type: 'cancelJobsMerge' } }
      case 'undoJobsMerge': {
        if (!lastMerge) return refuse('There is no merge to undo any more.')
        lastMerge = { ...lastMerge, undoing: true, problem: null }
        announce([])
        setTimeout(() => {
          if (!lastMerge) return
          lastMerge = {
            ...lastMerge,
            undoing: false,
            problem: 'main has a newer commit, so the merge cannot be undone on its own.'
          }
          announce([])
        }, 4000)
        return { result: { type: 'undoJobsMerge' } }
      }
      case 'keepJobsMerge':
        lastMerge = null
        announce([])
        return { result: { type: 'keepJobsMerge' } }
      case 'setJobFactory':
        factory.paused = command.paused ?? factory.paused
        factory.total = command.total ?? factory.total
        factory.perProject = command.perProject ?? factory.perProject
        announce([])
        return { result: { type: 'setJobFactory' } }
      case 'dismissJobsAway':
        hasAway = false
        announce([])
        return { result: { type: 'dismissJobsAway' } }
    }
  }

  return {
    // Sent again with the same id, a command gets its first answer.
    answer(command: JobCommand): Answer {
      const requestId = 'requestId' in command ? command.requestId : undefined
      const known = requestId === undefined ? undefined : answers.get(requestId)
      if (known) return known
      const answer = reply(command)
      if (requestId !== undefined) answers.set(requestId, answer)
      return answer
    },
    add,
    needsYou: () => inGroup('needsYou'),
    ofIssue: (key: string) =>
      [...jobs.values()].find(({ detail }) => detail.origin?.type === 'issue' && detail.origin.key === key)?.card.id ??
      null
  }
}
