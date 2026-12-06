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

// One Dark syntax hues from the app theme; avatars without an image pick one by name.
export const AVATAR_HUES = ['#61afef', '#d55fde', '#89ca78', '#e5c07b', '#ef596f', '#2bbac5', '#d19a66'] as const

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
