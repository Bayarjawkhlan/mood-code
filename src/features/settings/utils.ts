import { toast } from 'sonner'

import { SETTINGS_SECTIONS } from './constants'
import { DEFAULT_SETTINGS, useSettings } from './store'
import type { Settings, SettingsField, SettingsRowDef, SettingsSection } from './types'

type SectionEntry = (typeof SETTINGS_SECTIONS)[number]

const rowsOf = (section: SectionEntry): readonly SettingsRowDef[] => section.rows

export const getSection = (id: SettingsSection): SectionEntry =>
  SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0]

export const navGroups = () =>
  SETTINGS_SECTIONS.reduce<{ label: SectionEntry['group']; sections: SectionEntry[] }[]>((groups, section) => {
    const last = groups.at(-1)
    if (last && last.label === section.group) last.sections.push(section)
    else groups.push({ label: section.group, sections: [section] })
    return groups
  }, [])

export const searchRows = (query: string) => {
  const needle = query.trim().toLowerCase()
  return SETTINGS_SECTIONS.map((section) => ({
    section,
    rows: rowsOf(section).filter(
      (row) =>
        section.label.toLowerCase().includes(needle) ||
        row.title.toLowerCase().includes(needle) ||
        row.description.toLowerCase().includes(needle)
    )
  })).filter((match) => match.rows.length > 0)
}

const pick = (source: Settings, fields: SettingsField[]) =>
  Object.fromEntries(fields.map((field) => [field, source[field]])) as Partial<Settings>

export const sectionFields = (id: SettingsSection) => rowsOf(getSection(id)).map((row) => row.field)

export const isSectionDefault = (settings: Settings, id: SettingsSection) =>
  sectionFields(id).every((field) => settings[field] === DEFAULT_SETTINGS[field])

export const restoreSectionDefaults = (id: SettingsSection) => {
  const fields = sectionFields(id)
  const { update, ...current } = useSettings.getState()
  const previous = pick(current, fields)
  update(pick(DEFAULT_SETTINGS, fields))
  toast(`${getSection(id).label} settings restored to defaults`, {
    // The open dialog sets pointer-events: none on <body>, which the toaster inherits.
    className: 'pointer-events-auto',
    action: { label: 'Undo', onClick: () => useSettings.getState().update(previous) }
  })
}
