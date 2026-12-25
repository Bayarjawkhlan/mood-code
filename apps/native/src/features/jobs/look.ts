import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { JobAct, JobLook, JobLoss, JobProof } from '@mood-code/protocol'

export type LookButton = {
  key: string
  label: MessageDescriptor
  kind: 'primary' | 'secondary' | 'destructive'
  act: JobAct
  // Shown above the button: what this answer does that the others do not.
  detail?: string | MessageDescriptor
  // The reason Face ID shows; without one it is not asked.
  identity?: MessageDescriptor
}

export function lookLines(look: JobLook) {
  const details = new Set(lookButtons(look).map((button) => button.detail))
  return look.lines.filter((line) => !details.has(line.text))
}

// Every answer a look allows. What it does not allow is not here, so nothing the desktop would refuse can be pressed.
export function lookButtons({ id: lookId, facts }: JobLook): LookButton[] {
  switch (facts.action) {
    case 'start':
      return [
        ...(facts.canStart
          ? [
              {
                key: 'start',
                label: facts.askedBy ? msg`Start for them` : msg`Start now`,
                kind: 'primary' as const,
                act: { type: 'start' as const, lookId }
              }
            ]
          : []),
        ...(facts.canStart && facts.canStartAsMine
          ? [
              {
                key: 'startAsMine',
                label: msg`Start as my own`,
                kind: 'secondary' as const,
                act: { type: 'startAsMine' as const, lookId },
                detail: msg`Its agent then gets your own access, for a job somebody else asked for.`,
                identity: msg`Start the job as your own`
              }
            ]
          : [])
      ]
    case 'stop':
      return [
        {
          key: 'stop',
          label: facts.loss ? msg`Stop and keep its work` : msg`Stop`,
          kind: 'primary',
          act: { type: 'stop', lookId, loses: 'nothing' }
        },
        ...(facts.worktreeText === null
          ? []
          : [
              {
                key: 'worktree',
                label: msg`Stop and delete its worktree`,
                kind: 'destructive' as const,
                act: { type: 'stop' as const, lookId, loses: 'worktree' as const },
                detail: facts.worktreeText,
                identity: msg`Delete the job’s work`
              }
            ]),
        ...(facts.branchText === null
          ? []
          : [
              {
                key: 'branch',
                label: msg`Stop, delete worktree and branch`,
                kind: 'destructive' as const,
                act: { type: 'stop' as const, lookId, loses: 'worktreeAndBranch' as const },
                detail: facts.branchText,
                identity: msg`Delete the job’s work`
              }
            ])
      ]
    case 'takeAsIs':
      return [
        {
          key: 'takeAsIs',
          label: msg`Take it as it is`,
          kind: 'primary',
          act: { type: 'takeAsIs', lookId },
          identity: msg`Take the job as it is`
        }
      ]
    case 'finish':
      return [
        { key: 'finish', label: msg`Finish`, kind: 'primary', act: { type: 'finish', lookId, deleteWork: false } },
        ...(facts.deleteWorkText === null
          ? []
          : [
              {
                key: 'deleteWork',
                label: msg`Finish and delete its work`,
                kind: 'destructive' as const,
                act: { type: 'finish' as const, lookId, deleteWork: true },
                detail: facts.deleteWorkText,
                identity: msg`Delete the job’s work`
              }
            ])
      ]
    case 'throwAway':
      return facts.canThrowAway
        ? [
            {
              key: 'throwAway',
              label: msg`Throw away its work`,
              kind: 'destructive',
              act: { type: 'throwAway', lookId },
              identity: msg`Delete the job’s work`
            }
          ]
        : []
    case 'merge': {
      const { proof, target, asIs } = facts
      return [
        ...(facts.canMerge && proof.commit !== null
          ? [
              {
                key: 'merge',
                label: asIs ? msg`Merge it anyway` : msg`Merge`,
                kind: asIs ? ('destructive' as const) : ('primary' as const),
                act: { type: 'merge' as const, lookId, commit: proof.commit, target, asIs },
                identity: msg`Merge the job`
              }
            ]
          : []),
        ...(facts.canLetAgentMerge
          ? [
              {
                key: 'letAgentMerge',
                label: msg`Let the agent solve it`,
                kind: 'primary' as const,
                act: { type: 'letAgentMerge' as const, lookId }
              }
            ]
          : [])
      ]
    }
    case 'delete':
      return [
        {
          key: 'delete',
          label: msg`Delete job`,
          kind: 'destructive',
          act: { type: 'delete', lookId },
          ...(facts.reportChars !== null && { identity: msg`Delete the job and its report` })
        }
      ]
  }
}

// A look that has nothing to tell and one answer is no question.
export function asksNothing(look: JobLook) {
  return look.facts.action === 'finish' && look.lines.length === 0 && look.facts.deleteWorkText === null
}

export function lossOf({ facts }: JobLook): JobLoss | null {
  return facts.action === 'stop' || facts.action === 'finish' || facts.action === 'throwAway' ? facts.loss : null
}

export function proofOf({ facts }: JobLook): JobProof | null {
  return facts.action === 'takeAsIs' || facts.action === 'finish' || facts.action === 'merge' ? facts.proof : null
}
