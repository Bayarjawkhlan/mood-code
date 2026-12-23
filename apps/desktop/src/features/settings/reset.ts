import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { translate } from '@/lib/i18n'
import { defaultsOf, pick, sectionFields } from './changed'
import { useSettings } from './store'
import type { Settings, SettingsField, SettingsRowDef, SettingsSection } from './types'
import { getSection } from './utils'

export const applyWithUndo = (patch: Partial<Settings>, message: string) => {
  const { update, ...current } = useSettings.getState()
  const previous = pick(current, Object.keys(patch) as Array<SettingsField>)
  update(patch)
  toast(message, { action: { label: t`Undo`, onClick: () => useSettings.getState().update(previous) } })
}

export const resetSetting = (row: SettingsRowDef) => {
  const title = translate(row.title)
  applyWithUndo(defaultsOf([row.field]), t`${title} is back to its default`)
}

export const restoreSectionDefaults = (id: SettingsSection) => {
  const section = translate(getSection(id).label)
  applyWithUndo(defaultsOf(sectionFields(id)), t`${section} settings restored to defaults`)
}
