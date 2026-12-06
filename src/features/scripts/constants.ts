import { BugIcon, FlaskConicalIcon, HammerIcon, PackageIcon, PlayIcon, ServerIcon, WrenchIcon } from 'lucide-react'

export const SCRIPT_ICONS = [
  { id: 'play', label: 'Play', icon: PlayIcon },
  { id: 'test', label: 'Test', icon: FlaskConicalIcon },
  { id: 'build', label: 'Build', icon: HammerIcon },
  { id: 'debug', label: 'Debug', icon: BugIcon },
  { id: 'server', label: 'Server', icon: ServerIcon },
  { id: 'wrench', label: 'Wrench', icon: WrenchIcon },
  { id: 'package', label: 'Package', icon: PackageIcon }
] as const

export const STOP_GRACE_MS = 3000

export const SCRIPT_COMMAND_PREFIX = 'script.run.'

// Recording a script's shortcut borrows the keybinding recorder, so app shortcuts stand down meanwhile.
export const SCRIPT_RECORDER_ID = 'script.recorder'
