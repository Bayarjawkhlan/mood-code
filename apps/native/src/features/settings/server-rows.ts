import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { HelperRole, ServerSettingsView } from '@mood-code/protocol'

import type { IconName } from '@/components/icon'

type ToggleText = { label: MessageDescriptor; description: MessageDescriptor; icon?: IconName }

// Labels for the switches this app knows; a switch a newer desktop adds stays hidden until the app learns it.
export const TOGGLES: Record<string, ToggleText> = {
  commitAskDefaultBranch: {
    label: msg`Ask before committing to the default branch`,
    description: msg`Offers to check out a feature branch first when you commit on main.`
  },
  commitEditFirst: {
    label: msg`Let me edit the commit message first`,
    description: msg`Commit & push opens the generated message to change before it commits.`
  },
  worktreeFromRemote: {
    label: msg`Start from the remote branch`,
    description: msg`Fetch first, then branch from the base branch’s tip on the remote. Without a remote, or offline, the local branch is used.`
  },
  worktreeDeleteWithThread: {
    label: msg`Delete a worktree when its thread is deleted`,
    description: msg`A worktree with uncommitted changes is never deleted, and its branch is always kept.`
  },
  worktreeDeleteMerged: {
    label: msg`Delete worktrees whose branch is merged`,
    description: msg`Merged into the default branch, here or on the remote. Checked at launch and every hour.`
  },
  worktreeDeleteInactive: {
    label: msg`Delete worktrees of inactive threads`,
    description: msg`When the thread has had no activity for some days. Checked at launch and every hour.`
  },
  prDraft: {
    label: msg`Create as draft`,
    description: msg`New pull requests open as drafts, so nobody is asked to review them yet.`
  },
  prUseTemplate: {
    label: msg`Use the repository’s template`,
    description: msg`When the repository has a pull request template, the description starts from it.`
  },
  prFillWithAgent: {
    label: msg`Write the title and description with the commit message agent`,
    description: msg`The agent reads the branch’s commits and changes. Without it, the commits give the text.`
  },
  prOpenInBrowser: {
    label: msg`Open the pull request in the browser`,
    description: msg`On the desktop, after creating it. Otherwise a notice links to it.`
  },
  keepMainUpToDate: {
    label: msg`Keep local main up to date`,
    description: msg`When the desktop fetches, the local default branch moves up to the remote’s, unless it has commits or uncommitted changes of its own.`
  },
  snoozeUntilLimitReset: {
    label: msg`Snooze until limits reset`,
    description: msg`A thread stopped by a usage limit is snoozed until the limit resets.`
  },
  autoSettle: {
    label: msg`Auto-settle inactive threads`,
    description: msg`Settles threads with no activity and no running turn, at launch and every hour.`
  },
  autoSettleKeepUnread: {
    label: msg`Keep threads with unread replies`,
    description: msg`Inactivity does not settle a thread whose last reply you have not opened.`
  },
  autoSettleKeepOpenPr: {
    label: msg`Keep threads with an open pull request`,
    description: msg`Inactivity does not settle a thread that waits for a review or a merge.`
  },
  settleMerged: {
    label: msg`Settle threads whose pull request was merged`,
    description: msg`Once every open pull request of the thread is merged. Pinned threads stay.`
  },
  suggestPrompts: {
    label: msg`Suggest prompts`,
    description: msg`Offers what to send next in an empty message box, also on this phone. Claude and Codex use a little of your usage limit for it.`
  },
  threadTitles: {
    label: msg`Write thread titles`,
    description: msg`A small model names a thread from your first prompt. Off, the title is the prompt’s first line.`
  },
  keepAwake: {
    label: msg`Keep the computer awake while agents work`,
    description: msg`It does not go to sleep while a thread or an automation runs. The display may still sleep.`,
    icon: 'coffee'
  },
  subThreadsOtherProviders: {
    label: msg`Allow other providers for sub-threads`,
    description: msg`A sub-thread may run on another provider whenever the agent asks. Off, only when your latest prompt names that provider.`
  },
  subThreadsAutoClose: {
    label: msg`Close finished sub-threads`,
    description: msg`Two minutes after its result reached the parent, a sub-thread settles and its agent ends. A new prompt brings it back.`
  },
  coordinatorsApprove: {
    label: msg`Let coordinators approve permissions`,
    description: msg`When a sub-thread asks for permission, its parent thread’s agent may answer for you.`
  },
  settleScheduleRuns: {
    label: msg`Settle finished automation runs`,
    description: msg`A finished automation run moves to Settled.`
  },
  agentsUseSimulators: {
    label: msg`Agents can use simulators`,
    description: msg`New threads get tools to boot a simulator, tap, type and take screenshots.`
  },
  resumeAfterLimit: {
    label: msg`Continue after usage limits`,
    description: msg`When a turn stops on a usage limit, the desktop sends “Continue” once the limit resets.`,
    icon: 'resume'
  },
  autoCheckUpdates: {
    label: msg`Check for updates`,
    description: msg`The desktop checks for a new Mood Code at launch and every 6 hours.`,
    icon: 'refresh'
  }
}

type RowText = { label: MessageDescriptor; description: MessageDescriptor }

export const NUMBERS: Record<string, RowText> = {
  autoSettleDays: {
    label: msg`Days of inactivity before auto-settle`,
    description: msg`Any new prompt brings a settled thread back.`
  },
  worktreeInactiveDays: {
    label: msg`Days of inactivity`,
    description: msg`Any new prompt counts as activity. A running thread keeps its worktree.`
  },
  worktreeSettledDays: {
    label: msg`Days after settling`,
    description: msg`Counted from the last thread settled in the worktree. 0 removes it at once.`
  },
  subThreadsMax: {
    label: msg`Sub-threads running at once`,
    description: msg`For one thread’s agent. More wait for a free place.`
  },
  subThreadDepth: {
    label: msg`Levels of sub-threads`,
    description: msg`At 1, only the thread you started can start others.`
  }
}

type PickText = RowText & { options: Record<string, MessageDescriptor> }

export const PICKS: Record<string, PickText> = {
  mergeWith: {
    label: msg`Merge pull requests with`,
    description: msg`What a merge starts on. When the repository does not allow it, one that it allows.`,
    options: { last: msg`Last used`, squash: msg`Squash`, merge: msg`Merge commit`, rebase: msg`Rebase` }
  },
  worktreeWhenSettled: {
    label: msg`When every thread in a worktree is settled`,
    description: msg`Removing keeps the branch. A worktree with changes or commits that would be lost always stays.`,
    options: { keep: msg`Keep it`, ask: msg`Ask me`, remove: msg`Remove it after some days` }
  },
  agentCredits: {
    label: msg`Agent credits`,
    description: msg`“Leave out” removes lines such as “Co-Authored-By: Claude” from new commits and pull requests.`,
    options: { keep: msg`Leave as they are`, leaveOut: msg`Leave out` }
  }
}

type HelperText = RowText & { usual: MessageDescriptor; usualModel: MessageDescriptor }

export const HELPERS: Record<HelperRole, HelperText> = {
  threadTitles: {
    label: msg`Titles are written by`,
    description: msg`Only Claude and Codex can. A thread on another agent keeps its first line until you pick one here.`,
    usual: msg`The thread’s own account`,
    usualModel: msg`Cheapest`
  },
  commitMessages: {
    label: msg`Commit messages are written by`,
    description: msg`For an empty message box, and for the title and text of a pull request.`,
    usual: msg`Default agent`,
    usualModel: msg`Cheapest`
  },
  jobReviews: {
    label: msg`Jobs are reviewed by`,
    description: msg`Reads a job’s changes before they come to you. No other account is ever tried on its own.`,
    usual: msg`The builder’s own model`,
    usualModel: msg`Its usual model`
  }
}

export const LISTS = {
  fallback: {
    label: msg`Fallback chain`,
    description: msg`Where a thread goes on when its account hits a usage limit.`
  },
  snooze: { label: msg`Snooze options`, description: msg`The choices in every snooze menu.` }
} satisfies Record<string, RowText>

export type ServerRow =
  | { type: 'toggle' | 'number' | 'pick'; key: string }
  | { type: 'helper'; role: HelperRole }
  | { type: 'list'; list: keyof typeof LISTS }

const toggle = (key: string): ServerRow => ({ type: 'toggle', key })
const number = (key: string): ServerRow => ({ type: 'number', key })
const pick = (key: string): ServerRow => ({ type: 'pick', key })
const helper = (role: HelperRole): ServerRow => ({ type: 'helper', role })

export type ServerSection = { title: MessageDescriptor; rows: readonly ServerRow[] }

export const SERVER_PAGES = {
  sourceControl: [
    {
      title: msg`Commits`,
      rows: [helper('commitMessages'), toggle('commitAskDefaultBranch'), toggle('commitEditFirst')]
    },
    {
      title: msg`Pull requests`,
      rows: [
        toggle('prDraft'),
        toggle('prUseTemplate'),
        toggle('prFillWithAgent'),
        toggle('prOpenInBrowser'),
        pick('mergeWith')
      ]
    },
    { title: msg`Branches`, rows: [toggle('keepMainUpToDate')] },
    { title: msg`Credits`, rows: [pick('agentCredits')] }
  ],
  worktreeRules: [
    { title: msg`New worktrees`, rows: [toggle('worktreeFromRemote')] },
    {
      title: msg`Cleanup`,
      rows: [
        toggle('worktreeDeleteWithThread'),
        toggle('worktreeDeleteMerged'),
        toggle('worktreeDeleteInactive'),
        number('worktreeInactiveDays'),
        pick('worktreeWhenSettled'),
        number('worktreeSettledDays')
      ]
    }
  ],
  agentBehavior: [
    { title: msg`Usage limits`, rows: [{ type: 'list', list: 'fallback' }, toggle('snoozeUntilLimitReset')] },
    { title: msg`Titles`, rows: [toggle('threadTitles'), helper('threadTitles')] },
    { title: msg`In a thread`, rows: [toggle('suggestPrompts')] },
    { title: msg`Jobs`, rows: [helper('jobReviews')] },
    { title: msg`Snooze`, rows: [{ type: 'list', list: 'snooze' }] },
    {
      title: msg`Settling`,
      rows: [
        toggle('autoSettle'),
        number('autoSettleDays'),
        toggle('autoSettleKeepUnread'),
        toggle('autoSettleKeepOpenPr'),
        toggle('settleMerged'),
        toggle('settleScheduleRuns')
      ]
    },
    { title: msg`Simulators`, rows: [toggle('agentsUseSimulators')] }
  ],
  subThreads: [
    {
      title: msg`Sub-threads`,
      rows: [
        number('subThreadsMax'),
        number('subThreadDepth'),
        toggle('subThreadsOtherProviders'),
        toggle('subThreadsAutoClose')
      ]
    },
    { title: msg`Permissions`, rows: [toggle('coordinatorsApprove')] }
  ],
  maintenance: [
    { title: msg`Updates`, rows: [toggle('autoCheckUpdates'), toggle('resumeAfterLimit')] },
    { title: msg`Power`, rows: [toggle('keepAwake')] }
  ]
} satisfies Record<string, readonly ServerSection[]>

export type ServerPage = keyof typeof SERVER_PAGES

export function rowText(row: ServerRow): RowText | undefined {
  switch (row.type) {
    case 'toggle':
      return TOGGLES[row.key]
    case 'number':
      return NUMBERS[row.key]
    case 'pick':
      return PICKS[row.key]
    case 'helper':
      return HELPERS[row.role]
    case 'list':
      return LISTS[row.list]
  }
}

export function rowId(row: ServerRow) {
  switch (row.type) {
    case 'helper':
      return `helper:${row.role}`
    case 'list':
      return `list:${row.list}`
    default:
      return row.key
  }
}

const isOn = (settings: ServerSettingsView, key: string) =>
  settings.toggles.some((candidate) => candidate.key === key && candidate.value)

// Shown only while what they depend on is on, as on the desktop.
function isParentOn(settings: ServerSettingsView, id: string) {
  switch (id) {
    case 'autoSettleDays':
    case 'autoSettleKeepUnread':
    case 'autoSettleKeepOpenPr':
      return isOn(settings, 'autoSettle')
    case 'worktreeInactiveDays':
      return isOn(settings, 'worktreeDeleteInactive')
    case 'worktreeSettledDays':
      return pickOf(settings, 'worktreeWhenSettled')?.value === 'remove'
    case 'helper:threadTitles':
      return isOn(settings, 'threadTitles')
    default:
      return true
  }
}

const pickOf = ({ agents }: ServerSettingsView, key: string) => agents?.picks.find((candidate) => candidate.key === key)

function hasRow(settings: ServerSettingsView, row: ServerRow): boolean {
  const { toggles, agents } = settings
  switch (row.type) {
    case 'toggle':
      return TOGGLES[row.key] !== undefined && toggles.some(({ key }) => key === row.key)
    case 'number':
      return NUMBERS[row.key] !== undefined && agents?.numbers.some(({ key }) => key === row.key) === true
    case 'pick':
      return PICKS[row.key] !== undefined && pickOf(settings, row.key) !== undefined
    case 'helper':
      return agents?.helpers.some(({ role }) => role === row.role) === true
    case 'list':
      return agents !== undefined
  }
}

export function isVisible(settings: ServerSettingsView, row: ServerRow) {
  return hasRow(settings, row) && isParentOn(settings, rowId(row))
}

export function visibleRows(rows: readonly ServerRow[], settings: ServerSettingsView) {
  return rows.filter((row) => isVisible(settings, row))
}

export function countOn(page: ServerPage, settings: ServerSettingsView) {
  const sections: readonly ServerSection[] = SERVER_PAGES[page]
  const toggles = sections
    .flatMap(({ rows }) => visibleRows(rows, settings))
    .flatMap((row) => (row.type === 'toggle' ? [row.key] : []))
  return { on: toggles.filter((key) => isOn(settings, key)).length, total: toggles.length }
}
