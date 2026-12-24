import { msg } from '@lingui/core/macro'
import {
  BotIcon,
  BrainIcon,
  ClockIcon,
  GaugeIcon,
  GitPullRequestIcon,
  InboxIcon,
  MessagesSquareIcon,
  PuzzleIcon,
  SettingsIcon,
  SparklesIcon,
  SquareKanbanIcon
} from 'lucide-react'

export const DEFAULT_SIDEBAR_WIDTH = 280

export const DEFAULT_EDITOR_WIDTH = 560

export const DEFAULT_TERMINAL_HEIGHT = 280

export const DEFAULT_RIGHT_SIDEBAR_WIDTH = 300

export const ZOOM_MIN = 0.5

export const ZOOM_MAX = 2

export const ZOOM_STEP = 0.1

export const FULLSCREEN_SETTLE_MS = 400

// ⌥⌘1–⌥⌘9 and the Go menu follow this order. A page with a path fills the window right of the rail.
export const GO_PAGES = [
  {
    id: 'workspace',
    label: msg`Threads`,
    title: msg`Go to Threads`,
    icon: MessagesSquareIcon,
    command: 'view.workspace',
    path: null
  },
  {
    id: 'inbox',
    label: msg`Inbox`,
    title: msg`Go to Inbox`,
    icon: InboxIcon,
    command: 'view.inbox',
    path: '/inbox'
  },
  {
    id: 'schedules',
    label: msg`Automations`,
    title: msg`Go to Automations`,
    icon: ClockIcon,
    command: 'view.schedules',
    path: '/schedules'
  },
  {
    id: 'skills',
    label: msg`Agent Hub`,
    title: msg`Go to Agent Hub`,
    icon: SparklesIcon,
    command: 'view.skills',
    path: '/skills'
  },
  {
    id: 'memory',
    label: msg`Memory`,
    title: msg`Go to Memory`,
    icon: BrainIcon,
    command: 'view.memory',
    path: '/memory'
  },
  {
    id: 'plugins',
    label: msg`Plugins`,
    title: msg`Go to Plugins`,
    icon: PuzzleIcon,
    command: 'view.plugins',
    path: '/plugins'
  },
  {
    id: 'pullRequests',
    label: msg`Pull requests`,
    title: msg`Go to Pull requests`,
    icon: GitPullRequestIcon,
    command: 'view.pullRequests',
    path: '/pull-requests'
  },
  {
    id: 'usage',
    label: msg`Usage`,
    title: msg`Go to Usage`,
    icon: GaugeIcon,
    command: 'view.usage',
    path: '/usage'
  },
  // Last, so the shortcuts of the pages before it stay what people learned.
  {
    id: 'jobs',
    label: msg`Jobs`,
    title: msg`Go to Jobs`,
    icon: SquareKanbanIcon,
    command: 'view.jobs',
    path: '/jobs'
  }
] as const

// Settings opens with ⌘, instead of a ⌥⌘ digit, so it stays out of the Go menu, and so does a bot.
export const PAGES = [
  ...GO_PAGES,
  {
    id: 'settings',
    label: msg`Settings`,
    title: msg`Open settings`,
    icon: SettingsIcon,
    command: 'general.settings',
    path: '/settings'
  },
  // Each bot is its own tab at /bots/<id>; the entry only makes those paths a full page.
  {
    id: 'bot',
    label: msg`Bot`,
    title: msg`New bot…`,
    icon: BotIcon,
    command: 'general.newBot',
    path: '/bots'
  }
] as const
