import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { PageId } from '@/features/shell/types'
import type { LucideIcon } from 'lucide-react'
import {
  BotIcon,
  BrainIcon,
  ClockIcon,
  CornerDownRightIcon,
  FileDiffIcon,
  FolderIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  HistoryIcon,
  InboxIcon,
  MessageSquareIcon,
  MonitorIcon,
  MoveHorizontalIcon,
  PinIcon,
  PuzzleIcon,
  ServerIcon,
  SparklesIcon,
  SquareKanbanIcon,
  SquareTerminalIcon,
  TypeIcon
} from 'lucide-react'
import type { BoardRow } from './row-board'
import type { CardLineId, FormItem, RowForms, RowPreset, RowSlot } from './row-layout'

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

export const SNOOZED_PAGE_SIZE = 10

// How many bots or projects show before Show more.
export const SECTION_ROWS = 6

export const SETTLED_ROWS = { shown: 5, spare: 5 } as const

export const ROW_ITEM_LABELS: Record<RowSlot, { label: MessageDescriptor; icon: LucideIcon }> = {
  title: { label: msg`Title`, icon: TypeIcon },
  time: { label: msg`Time`, icon: ClockIcon },
  pin: { label: msg({ message: 'Pin', context: 'thread row item' }), icon: PinIcon },
  pullRequest: { label: msg`Pull request`, icon: GitPullRequestIcon },
  subAgents: { label: msg`Sub-agents`, icon: BotIcon },
  branch: { label: msg`Branch`, icon: GitBranchIcon },
  project: { label: msg`Project`, icon: FolderIcon },
  agent: { label: msg`Agent`, icon: SquareTerminalIcon },
  computer: { label: msg`Computer`, icon: MonitorIcon },
  changes: { label: msg`Changed lines`, icon: FileDiffIcon },
  space: { label: msg({ message: 'Space', context: 'thread row item' }), icon: MoveHorizontalIcon }
}

export const ROW_FORM_LABELS: { [K in FormItem]: Record<RowForms[K], MessageDescriptor> } = {
  title: { one: msg`One line`, two: msg`Up to two lines` },
  branch: { auto: msg`When no branch row shows it`, always: msg`Always` },
  project: { tile: msg`Tile`, name: msg`Tile and name` },
  agent: { logo: msg`Logo`, model: msg`Logo and model` }
}

export const BOARD_ROW_LABELS: Record<BoardRow, MessageDescriptor> = {
  top: msg({ message: 'Top', context: 'line of a thread row' }),
  middle: msg({ message: 'Middle', context: 'line of a thread row' }),
  bottom: msg({ message: 'Bottom', context: 'line of a thread row' }),
  hidden: msg`Hidden`
}

export const ROW_PRESET_OPTIONS = [
  { id: 'one', label: msg`One line` },
  { id: 'two', label: msg`Two lines` },
  { id: 'card', label: msg`Card` }
] as const satisfies ReadonlyArray<{ id: RowPreset; label: MessageDescriptor }>

export const CARD_LINE_LABELS: Record<CardLineId, { label: MessageDescriptor; icon: LucideIcon }> = {
  origin: { label: msg`Where a sub-thread came from`, icon: CornerDownRightIcon },
  project: { label: msg`Project`, icon: FolderIcon },
  branch: { label: msg`Branch`, icon: GitBranchIcon },
  computer: { label: msg`Computer it runs on`, icon: ServerIcon },
  agent: { label: msg`Agent and model`, icon: SquareTerminalIcon },
  subAgents: { label: msg`Running sub-agents`, icon: BotIcon },
  pullRequests: { label: msg`Pull requests`, icon: GitPullRequestIcon }
}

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
