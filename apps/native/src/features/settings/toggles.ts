import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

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
    description: msg`After the days of inactivity set on the desktop. Checked at launch and every hour.`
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

// Shown only while their parent switch is on, as on the desktop.
const DEPENDS_ON: Record<string, string> = { autoSettleKeepUnread: 'autoSettle' }

export type ToggleSection = { title: MessageDescriptor; keys: readonly string[] }

export const TOGGLE_PAGES = {
  sourceControl: [
    { title: msg`Commits`, keys: ['commitAskDefaultBranch', 'commitEditFirst'] },
    {
      title: msg`Worktrees`,
      keys: ['worktreeFromRemote', 'worktreeDeleteWithThread', 'worktreeDeleteMerged', 'worktreeDeleteInactive']
    },
    {
      title: msg`Pull requests`,
      keys: ['prDraft', 'prUseTemplate', 'prFillWithAgent', 'prOpenInBrowser', 'keepMainUpToDate']
    }
  ],
  agentBehavior: [
    { title: msg`Usage limits`, keys: ['snoozeUntilLimitReset'] },
    { title: msg`Auto-settle`, keys: ['autoSettle', 'autoSettleKeepUnread', 'settleScheduleRuns'] },
    { title: msg`Simulators`, keys: ['agentsUseSimulators'] }
  ],
  maintenance: [{ title: msg`Updates`, keys: ['autoCheckUpdates', 'resumeAfterLimit'] }]
} satisfies Record<string, readonly ToggleSection[]>

export type TogglePage = keyof typeof TOGGLE_PAGES

export function visibleToggles(keys: readonly string[], values: ReadonlyMap<string, boolean>) {
  return keys.filter((key) => {
    const parent = DEPENDS_ON[key]
    return values.has(key) && TOGGLES[key] !== undefined && (parent === undefined || values.get(parent) === true)
  })
}

export function countOn(page: TogglePage, values: ReadonlyMap<string, boolean>) {
  const keys = TOGGLE_PAGES[page].flatMap((section) => visibleToggles(section.keys, values))
  return { on: keys.filter((key) => values.get(key) === true).length, total: keys.length }
}
