import {
  BookOpenIcon,
  BotIcon,
  CodeXmlIcon,
  DatabaseIcon,
  FlaskConicalIcon,
  FolderIcon,
  Gamepad2Icon,
  GlobeIcon,
  type LucideIcon,
  PackageIcon,
  PaletteIcon,
  RocketIcon,
  ServerIcon,
  ShoppingCartIcon,
  SmartphoneIcon,
  SquareTerminalIcon,
  WrenchIcon
} from 'lucide-react'

export const NO_PROJECT = 'none'

// Ids are saved in state.json; keep them in hue order (assignMissingColors steps through it by 5).
// Tiles draw them at 55% (projectTileStyle); recheck text contrast on light and dark surfaces when changing one.
export const PROJECT_COLORS = [
  { id: 'red', label: 'Red', light: '#dc2626', dark: '#b91c1c' },
  { id: 'orange', label: 'Orange', light: '#c2410c', dark: '#c2410c' },
  { id: 'yellow', label: 'Yellow', light: '#a16207', dark: '#a16207' },
  { id: 'green', label: 'Green', light: '#15803d', dark: '#15803d' },
  { id: 'teal', label: 'Teal', light: '#0f766e', dark: '#0f766e' },
  { id: 'sky', label: 'Sky', light: '#0369a1', dark: '#0369a1' },
  { id: 'blue', label: 'Blue', light: '#2563eb', dark: '#1d4ed8' },
  { id: 'indigo', label: 'Indigo', light: '#4f46e5', dark: '#4338ca' },
  { id: 'violet', label: 'Violet', light: '#7c3aed', dark: '#6d28d9' },
  { id: 'fuchsia', label: 'Fuchsia', light: '#a21caf', dark: '#86198f' },
  { id: 'pink', label: 'Pink', light: '#db2777', dark: '#be185d' },
  { id: 'slate', label: 'Slate', light: '#475569', dark: '#475569' }
] as const

export const PROJECT_INITIALS_MAX = 3

export const SNOOZE_OPTIONS = [
  { id: 'hour', label: 'For 1 hour' },
  { id: 'threeHours', label: 'For 3 hours' },
  { id: 'tomorrow', label: 'Until tomorrow, 9:00' },
  { id: 'monday', label: 'Until Monday, 9:00' }
] as const

export const PROJECT_SHORTCUT_COUNT = 9

// Ids are saved in state.json; renaming one drops the icon from projects that use it.
export const PROJECT_ICONS = [
  { id: 'folder', label: 'Folder', icon: FolderIcon },
  { id: 'code', label: 'Code', icon: CodeXmlIcon },
  { id: 'globe', label: 'Website', icon: GlobeIcon },
  { id: 'phone', label: 'Mobile app', icon: SmartphoneIcon },
  { id: 'server', label: 'Server', icon: ServerIcon },
  { id: 'database', label: 'Database', icon: DatabaseIcon },
  { id: 'terminal', label: 'Command line', icon: SquareTerminalIcon },
  { id: 'bot', label: 'Bot', icon: BotIcon },
  { id: 'package', label: 'Package', icon: PackageIcon },
  { id: 'rocket', label: 'Rocket', icon: RocketIcon },
  { id: 'palette', label: 'Design', icon: PaletteIcon },
  { id: 'book', label: 'Docs', icon: BookOpenIcon },
  { id: 'game', label: 'Game', icon: Gamepad2Icon },
  { id: 'shop', label: 'Shop', icon: ShoppingCartIcon },
  { id: 'lab', label: 'Experiment', icon: FlaskConicalIcon },
  { id: 'tool', label: 'Tool', icon: WrenchIcon }
] as const satisfies ReadonlyArray<{ id: string; label: string; icon: LucideIcon }>
