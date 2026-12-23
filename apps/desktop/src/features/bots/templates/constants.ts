import { msg } from '@lingui/core/macro'
import { CalendarIcon, CodeIcon, LifeBuoyIcon, RocketIcon, SirenIcon, UserIcon } from 'lucide-react'

export const TEMPLATE_CATEGORIES = [
  { id: 'coding', label: msg`Coding`, icon: CodeIcon },
  { id: 'releases', label: msg`Releases & CI`, icon: RocketIcon },
  { id: 'support', label: msg`Support & triage`, icon: LifeBuoyIcon },
  { id: 'planning', label: msg`Planning & docs`, icon: CalendarIcon },
  { id: 'ops', label: msg`Ops`, icon: SirenIcon },
  { id: 'personal', label: msg`Personal`, icon: UserIcon }
] as const

export const CONNECTORS = [
  { id: 'github', label: 'GitHub' },
  { id: 'slack', label: 'Slack' },
  { id: 'linear', label: 'Linear' },
  { id: 'google', label: 'Google' }
] as const

export const BOT_NAMES = [
  'Moss',
  'Juno',
  'Basil',
  'Wren',
  'Otis',
  'Miso',
  'Hazel',
  'Pip',
  'Olive',
  'Fern',
  'Biscuit',
  'Sage',
  'Nori',
  'Clover',
  'Rudi',
  'Maple',
  'Koda',
  'Poppy',
  'Tofu',
  'Alma',
  'Finch',
  'Ziggy',
  'Plum',
  'Remy',
  'Saffron',
  'Bruno',
  'Iris',
  'Pesto',
  'Lotte',
  'Gus'
] as const
