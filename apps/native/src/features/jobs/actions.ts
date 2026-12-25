import { Alert } from 'react-native'

import { msg, plural } from '@lingui/core/macro'
import type {
  JobAct,
  JobCard,
  JobCloseHow,
  JobDetail,
  JobInput,
  JobLook,
  JobLookAction,
  JobWhen,
  ReviewNoteInput
} from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { type Href, router } from 'expo-router'

import { request } from '@/connection/session'
import { loadJob, loadJobBoard } from '@/connection/sync'
import { confirmPush, loadGitStatus } from '@/features/git/actions'
import { hasChanges } from '@/features/git/utils'
import type { PlainAction } from '@/features/jobs/answers'
import { asksNothing } from '@/features/jobs/look'
import { SLOW_TIMEOUT_MS, requestOnce, tellFailure } from '@/features/jobs/request'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { openJob, openThread } from '@/lib/open-thread'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { jobTitle, keepAddedFollowUps, setDeletedHere, setPendingLook } from '@/stores/jobs'

function confirmed(title: string, message: string, yes: string, destructive = false) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: i18n._(msg`Cancel`), style: 'cancel', onPress: () => resolve(false) },
        { text: yes, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}

async function undo(undoId: string) {
  try {
    await requestOnce({ type: 'undoJobMove', undoId })
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  } catch (error) {
    await tellFailure(i18n._(msg`Could not undo it`), error)
  }
}

function tellDone(title: string, message: string, undoId: string | null) {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
  showToast('success', title, message, undoId === null ? {} : { undo: () => void undo(undoId) })
}

const DONE_TEXT: Record<JobAct['type'], ReturnType<typeof msg>> = {
  start: msg`It starts.`,
  startAsMine: msg`It starts with your own access.`,
  unqueue: msg`Back in Pending.`,
  goOnWithout: msg`It no longer waits for the job before it.`,
  pause: msg`Paused. Its work is kept.`,
  stop: msg`Stopped.`,
  handIn: msg`Its agent was asked to hand in.`,
  stopForReview: msg`Stopped. Look at what is there.`,
  answerPlan: msg`Your answer went to its agent.`,
  allowCheck: msg`The check runs.`,
  checkAgain: msg`It is checked again.`,
  takeAsIs: msg`Taken as it is. It waits under To review.`,
  askChanges: msg`Your request went to its agent.`,
  merge: msg`The merge has begun.`,
  letAgentMerge: msg`Its agent works on the conflict.`,
  cancelMerge: msg`It is not merged.`,
  finish: msg`Finished.`,
  close: msg`Closed.`,
  throwAway: msg`Its work is deleted.`,
  delete: msg`Deleted.`
}

export type ActOutcome = 'done' | 'failed' | { look: JobLook }

// A look in the answer means that nothing was done: what it was about has changed, and it has to be asked again.
export async function act(jobId: string, command: JobAct): Promise<ActOutcome> {
  const title = jobTitle(jobId) ?? i18n._(msg`Job`)
  try {
    const { done, look, undoId } = await requestOnce({ type: 'actOnJob', jobId, act: command })
    if (!done && look) return { look }
    if (!done) throw new Error(i18n._(msg`The computer did nothing. Look at the job again.`))
    tellDone(title, i18n._(DONE_TEXT[command.type]), undoId)
    if (command.type === 'delete') setDeletedHere(jobId)
    return 'done'
  } catch (error) {
    await tellFailure(title, error)
    return 'failed'
  }
}

function openLook(jobId: string, action: JobLookAction, look: JobLook | null = null) {
  setPendingLook(look)
  router.push({ pathname: '/job/[jobId]/look', params: { jobId, action } })
}

// These go through by themselves when the desktop would ask nothing, and answer with its question otherwise.
async function actOrAsk(jobId: string, action: 'start' | 'delete') {
  const outcome = await act(jobId, { type: action })
  if (typeof outcome === 'object') openLook(jobId, action, outcome.look)
}

async function finishOrAsk(jobId: string) {
  let look: JobLook
  try {
    look = (await request({ type: 'previewJob', jobId, action: 'finish' }, SLOW_TIMEOUT_MS)).look
  } catch (error) {
    await tellFailure(jobTitle(jobId) ?? i18n._(msg`Job`), error)
    return
  }
  if (!asksNothing(look)) return openLook(jobId, 'finish', look)
  const outcome = await act(jobId, { type: 'finish', lookId: look.id, deleteWork: false })
  if (typeof outcome === 'object') openLook(jobId, 'finish', outcome.look)
}

async function stopForReview(card: JobCard) {
  const isSure = await confirmed(
    i18n._(msg`Stop its agent and review what is there?`),
    i18n._(msg`Its work so far waits under To review.`),
    i18n._(msg`Stop and review`)
  )
  if (isSure) await act(card.id, { type: 'stopForReview' })
}

type JobSheet = 'ask' | 'edit' | 'when' | 'report' | 'output'

export function openJobPart(jobId: string, part: JobSheet, params: Record<string, string> = {}) {
  router.push({ pathname: `/job/[jobId]/${part}`, params: { jobId, ...params } } as Href)
}

// `close` and `ship` have menus of their own; what has to be read first opens the job.
export function runJobAction(card: JobCard, action: PlainAction) {
  const { id } = card
  switch (action) {
    case 'answer':
      if (card.threadId !== null) openThread(card.threadId)
      return
    case 'pickProject':
      return openJobPart(id, 'edit')
    case 'queue':
    case 'when':
      return openJobPart(id, 'when')
    case 'askChanges':
      return openJobPart(id, 'ask')
    case 'answerPlan':
    case 'allowCheck':
      return openJob(id)
    case 'start':
    case 'delete':
      void actOrAsk(id, action)
      return
    case 'finish':
      void finishOrAsk(id)
      return
    case 'stop':
    case 'takeAsIs':
    case 'throwAway':
    case 'merge':
      return openLook(id, action)
    case 'letAgentMerge':
      return openLook(id, 'merge')
    case 'stopForReview':
      void stopForReview(card)
      return
    case 'unqueue':
    case 'goOnWithout':
    case 'pause':
    case 'handIn':
    case 'checkAgain':
    case 'cancelMerge':
      void act(id, { type: action })
      return
  }
}

export const closeJob = (jobId: string, how: JobCloseHow) => void act(jobId, { type: 'close', how })

export type ShipPlan = 'commit' | 'push' | 'createPr'

export async function shipJob(threadId: string, plan: ShipPlan) {
  const status = await loadGitStatus(threadId)
  if (!status) {
    showToast('failure', i18n._(msg`Git did not answer`), i18n._(msg`Could not read the state of the job’s folder.`))
    return
  }
  if (hasChanges(status)) {
    const commitPlan = plan === 'push' ? 'commitPush' : plan
    router.push({ pathname: '/thread/[threadId]/commit', params: { threadId, plan: commitPlan } })
  } else if (plan === 'commit') {
    showToast('success', i18n._(msg`Nothing to commit`), i18n._(msg`Everything the job changed is committed.`))
  } else {
    confirmPush(threadId, status, plan === 'createPr')
  }
}

export async function answerPlan(jobId: string, at: number, text: string | null) {
  const command: JobAct =
    text === null ? { type: 'answerPlan', at, approve: true } : { type: 'answerPlan', at, approve: false, text }
  const outcome = await act(jobId, command)
  if (outcome === 'failed') await loadJob(jobId)
  return outcome === 'done'
}

export async function askChanges(jobId: string, text: string, notes: ReviewNoteInput[]) {
  const outcome = await act(jobId, {
    type: 'askChanges',
    ...(text !== '' && { text }),
    ...(notes.length > 0 && { notes })
  })
  return outcome === 'done'
}

export async function allowCheck(detail: JobDetail) {
  const { card, check } = detail
  const asks = check?.asksFor
  if (!asks) return
  const { by } = asks
  const command = check.command
  const isSure = await confirmed(
    i18n._(msg`Run the check for this state of the files?`),
    command === null
      ? i18n._(msg`${by} asked for this job. The check runs what is in its files on your computer.`)
      : i18n._(msg`${by} asked for this job. “${command}” runs what is in its files on your computer.`),
    i18n._(msg`Run the check`)
  )
  if (!isSure || !(await confirmIdentity(i18n._(msg`Run the check of this job`)))) return
  const outcome = await act(card.id, { type: 'allowCheck', tree: asks.tree, at: asks.at })
  if (outcome === 'failed') await loadJob(card.id)
}

export async function queueJob(jobId: string, when: JobWhen, runsOnAuto: boolean) {
  const title = jobTitle(jobId) ?? i18n._(msg`Job`)
  try {
    const { undoId } = await requestOnce({ type: 'queueJob', jobId, when, ...(runsOnAuto && { runsOnAuto }) })
    tellDone(title, undoId === null ? i18n._(msg`There is room, so it starts now.`) : i18n._(msg`Queued.`), undoId)
    return true
  } catch (error) {
    await tellFailure(title, error)
    return false
  }
}

export type AfterAdd = 'nothing' | 'queue'

// Resolves to the ids of the new jobs, or null when it is not known whether there are any.
export async function addJobs(jobs: JobInput[], after: AfterAdd): Promise<string[] | null> {
  let jobIds: string[]
  try {
    jobIds = (await requestOnce({ type: 'addJobs', jobs })).jobIds
  } catch (error) {
    await tellFailure(i18n._(msg`Not added`), error)
    return null
  }
  const count = jobIds.length
  const title = i18n._(msg`${plural(count, { one: '# job added', other: '# jobs added' })}`)
  if (after === 'nothing') {
    tellDone(title, i18n._(msg`Nothing starts before you queue it.`), null)
    return jobIds
  }
  try {
    for (const jobId of jobIds) await requestOnce({ type: 'queueJob', jobId, when: { type: 'room' } })
    const starts = msg`${plural(count, { one: 'It starts', other: 'They start' })} as soon as there is room.`
    tellDone(title, i18n._(starts), null)
  } catch (error) {
    await tellFailure(i18n._(msg`Added, but not queued`), error)
  }
  return jobIds
}

export async function addFollowUps(jobId: string, at: number, picks: number[]) {
  try {
    const { jobIds } = await requestOnce({ type: 'addJobFollowUps', jobId, at, picks })
    keepAddedFollowUps(jobId, at, picks)
    const count = jobIds.length
    tellDone(
      i18n._(msg`${plural(count, { one: '# job added', other: '# jobs added' })}`),
      i18n._(msg`Nothing starts before you queue it.`),
      null
    )
    return true
  } catch (error) {
    await tellFailure(i18n._(msg`Not added`), error)
    return false
  }
}

export async function copyJob(card: JobCard) {
  try {
    const { jobId } = await requestOnce({ type: 'copyJob', jobId: card.id })
    tellDone(card.title, i18n._(msg`Copied as a new job in Pending.`), null)
    openJob(jobId)
  } catch (error) {
    await tellFailure(i18n._(msg`Not copied`), error)
  }
}

// The desktop answers with the thread's own job when it has one already.
export async function makeJobOfThread(threadId: string) {
  try {
    const { jobId } = await request({ type: 'addJobFromThread', threadId }, SLOW_TIMEOUT_MS)
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    openJob(jobId)
  } catch (error) {
    await tellFailure(i18n._(msg`Could not make a job of it`), error)
  }
}

export async function setFactory(change: { paused?: boolean; total?: number; perProject?: number }) {
  try {
    await request({ type: 'setJobFactory', ...change })
    return true
  } catch (error) {
    await tellFailure(i18n._(msg`Could not change the factory`), error)
    return false
  }
}

export async function dismissAway() {
  void Haptics.selectionAsync()
  try {
    await request({ type: 'dismissJobsAway' })
  } catch (error) {
    await tellFailure(i18n._(msg`Could not close the summary`), error)
  }
}

export function openMergeAll(projectId: string, branch: string | null) {
  router.push({ pathname: '/jobs-merge', params: { projectId, ...(branch !== null && { branch }) } })
}

export async function undoMerge(projectId: string, commit: string, target: string) {
  const isSure = await confirmed(
    i18n._(msg`Undo the merge into ${target}?`),
    i18n._(msg`${target} goes back to the commit it had before the merge.`),
    i18n._(msg`Undo the merge`),
    true
  )
  if (!isSure) return
  try {
    await request({ type: 'undoJobsMerge', projectId, commit }, SLOW_TIMEOUT_MS)
    // The card on the board says how it goes on.
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
  } catch (error) {
    await tellFailure(i18n._(msg`Could not undo the merge`), error)
    await loadJobBoard()
  }
}

export async function keepMerge(projectId: string, commit: string) {
  void Haptics.selectionAsync()
  try {
    await request({ type: 'keepJobsMerge', projectId, commit })
  } catch (error) {
    await tellFailure(i18n._(msg`That did not work`), error)
  }
}

export async function cancelBranchMerge(projectId: string, branch: string) {
  try {
    await request({ type: 'cancelJobsMerge', projectId, branch })
    tellDone(branch, i18n._(msg`It is not merged.`), null)
  } catch (error) {
    await tellFailure(i18n._(msg`Could not call it off`), error)
  }
}
