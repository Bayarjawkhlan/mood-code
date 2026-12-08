import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { EnvironmentsSection } from '@/features/environments/components/environments-section'
import { FormattersSection } from '@/features/formatter/components/formatters-section'
import { LanguageServerStatus } from '@/features/language-server/components/language-server-status'
import { MemorySection } from '@/features/memory/components/memory-section'
import { TestNotificationRow } from '@/features/notifications/components/test-notification-row'
import { DevicesSection } from '@/features/remote/components/devices-section'
import { SavedPromptsSection } from '@/features/saved-prompts/components/saved-prompts-section'
import { KeybindingsSection } from '@/features/shortcuts/components/keybindings-section'
import { SimulatorsSection } from '@/features/simulators/components/simulators-section'
import { SourceControlSection } from '@/features/source-control/components/source-control-section'
import { ClearHistoryButton } from '@/features/terminal/components/clear-history-button'
import { AboutSection } from '@/features/updates/components/about-section'
import { openUsageDashboard } from '@/features/usage/utils'
import { ChartAreaIcon } from 'lucide-react'
import type { SettingsRowDef, SettingsSectionDef } from '../types'
import { componentOf } from '../utils'
import { ArchiveSection } from './archive-section'
import { ProjectsSection } from './projects-section'
import { ProvidersSection } from './providers-section'
import { SettingsCard, SettingsRowFrame } from './settings-card'
import { UsageList } from './usage-list'
import { VoiceModelRow } from './voice-model-row'

type SettingsSectionBodyProps = {
  section: SettingsSectionDef
  // Only these rows, as search narrows them; omitted shows the whole section.
  rows?: ReadonlyArray<SettingsRowDef>
}

export const SettingsSectionBody = ({ section, rows }: SettingsSectionBodyProps) => {
  const { t } = useLingui()

  if (rows) return <SettingsCard rows={rows} />
  const component = componentOf(section)
  switch (component) {
    case null:
      return <SettingsCard rows={section.rows} />
    case 'providers':
      return <ProvidersSection />
    case 'voice':
      return (
        <SettingsCard rows={section.rows}>
          <VoiceModelRow />
        </SettingsCard>
      )
    case 'keybindings':
      return <KeybindingsSection />
    case 'projects':
      return <ProjectsSection />
    case 'archive':
      return <ArchiveSection />
    case 'memory':
      return <MemorySection />
    case 'savedPrompts':
      return <SavedPromptsSection />
    case 'formatters':
      return <FormattersSection />
    case 'editor':
      return (
        <SettingsCard rows={section.rows}>
          <LanguageServerStatus />
        </SettingsCard>
      )
    case 'sourceControl':
      return <SourceControlSection rows={section.rows} />
    case 'simulators':
      return <SimulatorsSection rows={section.rows} />
    case 'devices':
      return <DevicesSection />
    case 'environments':
      return <EnvironmentsSection />
    case 'about':
      return <AboutSection rows={section.rows} />
    case 'notifications':
      return (
        <SettingsCard rows={section.rows}>
          <TestNotificationRow />
        </SettingsCard>
      )
    case 'usage':
      return (
        <>
          <div className='rounded-lg border bg-card'>
            <UsageList />
            <div className='border-t p-2'>
              <Button variant='ghost' size='sm' className='text-[13px]' onClick={openUsageDashboard}>
                <ChartAreaIcon data-icon='inline-start' />
                <Trans>Open usage dashboard</Trans>
              </Button>
            </div>
          </div>
          <SettingsCard rows={section.rows} />
        </>
      )
    case 'terminal':
      return (
        <SettingsCard rows={section.rows}>
          <SettingsRowFrame
            id='terminal-history'
            title={t`Clear terminal history`}
            description={t`Forget the commands run in Mood Code’s terminals, for all projects.`}
          >
            <ClearHistoryButton id='terminal-history' describedBy='terminal-history-description' scope={null} />
          </SettingsRowFrame>
        </SettingsCard>
      )
  }
}
