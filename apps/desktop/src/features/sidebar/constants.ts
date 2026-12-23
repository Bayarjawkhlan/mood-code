import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { PageId } from '@/features/shell/types'
import type { LucideIcon } from 'lucide-react'
import {
  BrainIcon,
  ClockIcon,
  GitPullRequestIcon,
  HistoryIcon,
  InboxIcon,
  MessageSquareIcon,
  PuzzleIcon,
  SparklesIcon,
  SquareKanbanIcon
} from 'lucide-react'

type NavItem = {
  id: string
  page: PageId | null
  label: MessageDescriptor
  description: MessageDescriptor
  icon: LucideIcon
  pinned: boolean
  available: boolean
}

export const ALL_PROJECTS_VALUE = 'all projects'
export const NO_PROJECT_VALUE = 'no project'

export const PARKED_PAGE_SIZE = 10

// Long enough that moving the pointer down the list does not flash a card on every row.
export const HOVER_CARD_DELAY_MS = 500

// Rail order by default. `available: false` hides an item whose page is not built yet; flipping it on shows it where
// the user's saved order puts it.
export const NAV_ITEMS = [
  {
    id: 'inbox',
    page: 'inbox',
    label: msg`Inbox`,
    description: msg`Threads that need you, are working or finished unread`,
    icon: InboxIcon,
    pinned: true,
    available: true
  },
  {
    id: 'threads',
    page: 'workspace',
    label: msg`Threads`,
    description: msg`The open threads and their splits`,
    icon: MessageSquareIcon,
    pinned: true,
    available: true
  },
  {
    id: 'jobs',
    page: 'jobs',
    label: msg`Jobs`,
    description: msg`Work for your agents on a board: what waits, runs and is done`,
    icon: SquareKanbanIcon,
    pinned: true,
    available: true
  },
  {
    id: 'findSessions',
    page: null,
    label: msg`Find sessions`,
    description: msg`Find and import sessions from your agent CLIs`,
    icon: HistoryIcon,
    pinned: true,
    available: true
  },
  {
    id: 'schedules',
    page: 'schedules',
    label: msg`Automations`,
    description: msg`Prompts that run on a timer`,
    icon: ClockIcon,
    pinned: true,
    available: true
  },
  {
    id: 'memory',
    page: 'memory',
    label: msg`Memory`,
    description: msg`Notes about you and your projects that agents read`,
    icon: BrainIcon,
    pinned: false,
    available: true
  },
  {
    id: 'skills',
    page: 'skills',
    label: msg`Agent Hub`,
    description: msg`Skills, instructions, hooks and MCPs`,
    icon: SparklesIcon,
    pinned: false,
    available: true
  },
  {
    id: 'plugins',
    page: 'plugins',
    label: msg`Plugins`,
    description: msg`Language servers, formatters and icon themes`,
    icon: PuzzleIcon,
    pinned: false,
    available: true
  },
  {
    id: 'pullRequests',
    page: 'pullRequests',
    label: msg`Pull requests`,
    description: msg`Pull requests across every project`,
    icon: GitPullRequestIcon,
    pinned: false,
    available: true
  }
] as const satisfies ReadonlyArray<NavItem>
