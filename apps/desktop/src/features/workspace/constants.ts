import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import {
  BookOpenIcon,
  BotIcon,
  CodeXmlIcon,
  DatabaseIcon,
  FlaskConicalIcon,
  FolderIcon,
  Gamepad2Icon,
  GlobeIcon,
  PackageIcon,
  PaletteIcon,
  RocketIcon,
  ServerIcon,
  ShoppingCartIcon,
  SmartphoneIcon,
  SquareTerminalIcon,
  WrenchIcon
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { SnoozePreset } from './types'

export const NO_PROJECT = 'none'

// Ids are saved in state.json; keep them in hue order (assignMissingColors steps through it by 5).
// Tiles draw them at 55% (projectTileStyle); recheck text contrast on light and dark surfaces when changing one.
export const PROJECT_COLORS = [
  { id: 'red', label: msg`Red`, light: '#dc2626', dark: '#b91c1c' },
  { id: 'orange', label: msg`Orange`, light: '#c2410c', dark: '#c2410c' },
  { id: 'yellow', label: msg`Yellow`, light: '#a16207', dark: '#a16207' },
  { id: 'green', label: msg`Green`, light: '#15803d', dark: '#15803d' },
  { id: 'teal', label: msg`Teal`, light: '#0f766e', dark: '#0f766e' },
  { id: 'sky', label: msg`Sky`, light: '#0369a1', dark: '#0369a1' },
  { id: 'blue', label: msg`Blue`, light: '#2563eb', dark: '#1d4ed8' },
  { id: 'indigo', label: msg`Indigo`, light: '#4f46e5', dark: '#4338ca' },
  { id: 'violet', label: msg`Violet`, light: '#7c3aed', dark: '#6d28d9' },
  { id: 'fuchsia', label: msg`Fuchsia`, light: '#a21caf', dark: '#86198f' },
  { id: 'pink', label: msg`Pink`, light: '#db2777', dark: '#be185d' },
  { id: 'slate', label: msg`Slate`, light: '#475569', dark: '#475569' }
] as const

export const PROJECT_INITIALS_MAX = 3

// In `Date.getDay()` order.
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

export const SNOOZE_DAYS = [
  'today',
  'tomorrow',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday'
] as const

export const DEFAULT_SNOOZE_PRESETS: ReadonlyArray<SnoozePreset> = [
  { kind: 'at', day: 'today', time: '18:00' },
  { kind: 'after', minutes: 60 },
  { kind: 'after', minutes: 180 },
  { kind: 'at', day: 'tomorrow', time: '09:00' },
  { kind: 'at', day: 'monday', time: '09:00' }
]

// Offered in order by Add option, skipping any already in the list.
export const SNOOZE_ADD_CANDIDATES: ReadonlyArray<SnoozePreset> = [
  ...DEFAULT_SNOOZE_PRESETS,
  { kind: 'after', minutes: 30 },
  { kind: 'at', day: 'saturday', time: '09:00' },
  { kind: 'after', minutes: 24 * 60 }
]

export const MAX_SNOOZE_PRESETS = 8

export const MAX_SNOOZE_MINUTES = 30 * 24 * 60

export const SNOOZE_UNITS = [
  { id: 'minutes', minutes: 1 },
  { id: 'hours', minutes: 60 },
  { id: 'days', minutes: 24 * 60 }
] as const

export const PROJECT_SHORTCUT_COUNT = 9

// Ids are saved in state.json; renaming one drops the icon from projects that use it.
export const PROJECT_ICONS = [
  { id: 'folder', label: msg`Folder`, icon: FolderIcon },
  { id: 'code', label: msg`Code`, icon: CodeXmlIcon },
  { id: 'globe', label: msg`Website`, icon: GlobeIcon },
  { id: 'phone', label: msg`Mobile app`, icon: SmartphoneIcon },
  { id: 'server', label: msg`Server`, icon: ServerIcon },
  { id: 'database', label: msg`Database`, icon: DatabaseIcon },
  { id: 'terminal', label: msg`Command line`, icon: SquareTerminalIcon },
  { id: 'bot', label: msg`Bot`, icon: BotIcon },
  { id: 'package', label: msg`Package`, icon: PackageIcon },
  { id: 'rocket', label: msg`Rocket`, icon: RocketIcon },
  { id: 'palette', label: msg`Design`, icon: PaletteIcon },
  { id: 'book', label: msg`Docs`, icon: BookOpenIcon },
  { id: 'game', label: msg`Game`, icon: Gamepad2Icon },
  { id: 'shop', label: msg`Shop`, icon: ShoppingCartIcon },
  { id: 'lab', label: msg`Experiment`, icon: FlaskConicalIcon },
  { id: 'tool', label: msg`Tool`, icon: WrenchIcon }
] as const satisfies ReadonlyArray<{ id: string; label: MessageDescriptor; icon: LucideIcon }>
