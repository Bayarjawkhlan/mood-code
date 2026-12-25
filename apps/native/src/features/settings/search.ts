import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { CAPABILITY_WORKTREES } from '@mood-code/protocol'
import type { Href } from 'expo-router'

import { TOGGLES, TOGGLE_PAGES, type TogglePage } from '@/features/settings/toggles'
import type { Translate } from '@/locales/i18n'

export type SettingsPart = 'phone' | 'desktop'

type SettingsScreen = {
  part: SettingsPart
  href: Href
  title: MessageDescriptor
  rows: readonly MessageDescriptor[]
  toggles?: TogglePage
  capability?: string
}

// A new row on a settings screen needs its label here too, or the search misses it.
const SCREENS: readonly SettingsScreen[] = [
  {
    part: 'phone',
    href: '/settings/appearance',
    title: msg`Appearance`,
    rows: [msg`Color scheme`, msg`Themes`, msg`Text size`, msg`Custom font size`, msg`Code and diffs`]
  },
  { part: 'phone', href: '/settings/language', title: msg`Language`, rows: [] },
  { part: 'phone', href: '/settings/keyboard', title: msg`Keyboard`, rows: [msg`Return key`] },
  {
    part: 'phone',
    href: '/settings/microphone',
    title: msg`Microphone`,
    rows: [msg`Transcribes on`, msg`Dictation language`]
  },
  {
    part: 'phone',
    href: '/settings/notifications',
    title: msg`Notifications`,
    rows: [msg`In-app alerts`, msg`Needs your answer`, msg`Turn finished`]
  },
  { part: 'phone', href: '/settings/security', title: msg`Security`, rows: [msg`Ask for Face ID or passcode`] },
  {
    part: 'phone',
    href: '/settings/organization',
    title: msg`Organization`,
    rows: [msg`Group threads`, msg`Sort threads by`, msg`Settled section`]
  },
  {
    part: 'phone',
    href: '/settings/thread-behavior',
    title: msg`Thread behavior`,
    rows: [msg`Confirm before settling`, msg`Open the last thread`]
  },
  {
    part: 'phone',
    href: '/settings/environments',
    title: msg`Environments`,
    rows: [msg`Desktops`, msg`Pair another desktop`, msg`Forget desktop`]
  },
  {
    part: 'phone',
    href: '/settings/about',
    title: msg`About Mood Code`,
    rows: [msg`Versions`, msg`Protocol`, msg`This phone’s key`]
  },
  { part: 'phone', href: '/settings/licenses', title: msg`Licenses`, rows: [] },
  {
    part: 'desktop',
    href: '/settings/new-threads',
    title: msg`New threads`,
    rows: [msg`Default workspace`, msg`Default permissions`, msg`Full access`]
  },
  { part: 'desktop', href: '/settings/default-model', title: msg`Default model`, rows: [] },
  { part: 'desktop', href: '/settings/agent-behavior', title: msg`Agent behavior`, rows: [], toggles: 'agentBehavior' },
  { part: 'desktop', href: '/settings/source-control', title: msg`Source control`, rows: [], toggles: 'sourceControl' },
  {
    part: 'desktop',
    href: '/settings/provider-accounts',
    title: msg`Provider accounts`,
    rows: [msg`Sign in`, msg`Sign out`]
  },
  {
    part: 'desktop',
    href: '/settings/worktrees',
    title: msg`Worktrees`,
    rows: [msg`Removed lately`],
    capability: CAPABILITY_WORKTREES
  },
  { part: 'desktop', href: '/settings/archived', title: msg`Archived threads`, rows: [msg`Unarchive`] },
  { part: 'desktop', href: '/settings/usage', title: msg`Usage`, rows: [msg`Limits`, msg`Providers`] },
  { part: 'desktop', href: '/settings/maintenance', title: msg`Maintenance`, rows: [], toggles: 'maintenance' }
]

export type SettingsMatch = { id: string; part: SettingsPart; href: Href; label: string; screen: string | null }

type Missing = { toggle: (toggle: string) => boolean; capability: (capability: string) => boolean }

// `missing` names what this desktop does not have, so a result never opens a screen without its row.
export function searchSettings(t: Translate, query: string, missing: Missing): SettingsMatch[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const inLabel: SettingsMatch[] = []
  const inScreen: SettingsMatch[] = []
  for (const { part, href, title, rows, toggles, capability } of SCREENS) {
    if (capability !== undefined && missing.capability(capability)) continue
    const screen = t(title)
    const switches = (toggles ? TOGGLE_PAGES[toggles] : []).flatMap((section) => section.keys)
    const labels = [
      ...rows.map((row) => t(row)),
      ...switches.flatMap((key) => (TOGGLES[key] && !missing.toggle(key) ? [t(TOGGLES[key].label)] : []))
    ]
    const add = (label: string, parent: string | null) => {
      const text = label.toLowerCase()
      const context = `${text} ${screen.toLowerCase()}`
      const match = { id: `${screen}/${label}`, part, href, label, screen: parent }
      if (words.every((word) => text.includes(word))) inLabel.push(match)
      else if (words.every((word) => context.includes(word))) inScreen.push(match)
    }
    add(screen, null)
    for (const label of labels) add(label, screen)
  }
  return [...inLabel, ...inScreen]
}
