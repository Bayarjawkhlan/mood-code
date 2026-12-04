import { KeybindingsSection } from '@/features/shortcuts/components/keybindings-section'

import type { SettingsRowDef, SettingsSectionDef } from '../types'
import { componentOf } from '../utils'
import { AccountsSection } from './accounts-section'
import { SettingsCard } from './settings-card'
import { VoiceModelRow } from './voice-model-row'

type SettingsSectionBodyProps = {
  section: SettingsSectionDef
  // Only these rows, as search narrows them; omitted shows the whole section.
  rows?: readonly SettingsRowDef[]
}

export const SettingsSectionBody = ({ section, rows }: SettingsSectionBodyProps) => {
  if (rows) return <SettingsCard rows={rows} />
  const component = componentOf(section)
  switch (component) {
    case null:
      return <SettingsCard rows={section.rows} />
    case 'accounts':
      return <AccountsSection />
    case 'voice':
      return (
        <SettingsCard rows={section.rows}>
          <VoiceModelRow />
        </SettingsCard>
      )
    case 'keybindings':
      return <KeybindingsSection />
  }
}
