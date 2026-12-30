import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { ServicesSection } from '@/features/connections/components/services-section'
import { EnvironmentsSection } from '@/features/environments/components/environments-section'
import { LanguageServerStatus } from '@/features/language-server/components/language-server-status'
import { MemorySection } from '@/features/memory/components/memory-section'
import { MusicSection } from '@/features/music/components/music-section'
import { TestNotificationRow } from '@/features/notifications/components/test-notification-row'
import { OrchestrationSection } from '@/features/orchestration/components/orchestration-section'
import { DevicesSection } from '@/features/remote/components/devices-section'
import { OpenSetupRow } from '@/features/setup/components/open-setup-row'
import { KeybindingsSection } from '@/features/shortcuts/components/keybindings-section'
import { SimulatorsSection } from '@/features/simulators/components/simulators-section'
import { SnippetsSection } from '@/features/snippets/components/snippets-section'
import { SourceControlSection } from '@/features/source-control/components/source-control-section'
import { ClearHistoryButton } from '@/features/terminal/components/clear-history-button'
import { ThemePicker } from '@/features/themes/components/theme-picker'
import { AboutSection } from '@/features/updates/components/about-section'
import { openUsageDashboard } from '@/features/usage/utils'
import { DictateAnywhereStatus } from '@/features/voice/components/dictate-anywhere-status'
import { WorktreeList } from '@/features/worktrees/components/worktree-list'
import { ChartAreaIcon } from 'lucide-react'
import { NOTIFICATION_RINGS } from '../constants'
import type { SettingsRowDef, SettingsSectionDef } from '../types'
import { componentOf } from '../utils'
import { ArchiveSection } from './archive-section'
import { NotificationEvents } from './notification-events'
import { PermissionsSection } from './permissions-section'
import { ProjectsSection } from './projects-section'
import { ProvidersSection } from './providers-section'
import { SettingsCard, SettingsRowFrame } from './settings-card'
import { SettingsFileRow } from './settings-file-row'
import { UsageList } from './usage-list'
import { VoiceModelsCard } from './voice-models-card'

type SettingsSectionBodyProps = {
  section: SettingsSectionDef
  // Only these rows, as search narrows them; omitted shows the whole section.
  rows?: ReadonlyArray<SettingsRowDef>
}

const isEventRow = (row: SettingsRowDef) => NOTIFICATION_RINGS.some((entry) => entry.field === row.field)

const isAnywhereRow = (row: SettingsRowDef) => row.field === 'voiceAnywhere' || row.field === 'voiceAnywhereKey'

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
        <div className='flex flex-col gap-8'>
          <VoiceModelsCard />
          <SettingsCard rows={section.rows.filter((row) => !row.group)} />
          <SettingsCard rows={section.rows.filter(isAnywhereRow)}>
            <DictateAnywhereStatus />
          </SettingsCard>
          <SettingsCard rows={section.rows.filter((row) => row.group && !isAnywhereRow(row))} />
        </div>
      )
    case 'music':
      return <MusicSection rows={section.rows} />
    case 'keybindings':
      return <KeybindingsSection />
    case 'projects':
      return <ProjectsSection />
    case 'archive':
      return <ArchiveSection />
    case 'memory':
      return <MemorySection />
    case 'editor':
      return (
        <SettingsCard rows={section.rows}>
          <LanguageServerStatus />
        </SettingsCard>
      )
    case 'snippets':
      return <SnippetsSection />
    case 'sourceControl':
      return <SourceControlSection rows={section.rows} />
    case 'simulators':
      return <SimulatorsSection rows={section.rows} />
    case 'permissions':
      return <PermissionsSection />
    case 'services':
      return <ServicesSection />
    case 'devices':
      return <DevicesSection />
    case 'environments':
      return <EnvironmentsSection />
    case 'worktrees':
      return (
        <div className='flex flex-col gap-8'>
          <SettingsCard rows={section.rows} />
          <WorktreeList />
        </div>
      )
    case 'general':
      return (
        <SettingsCard rows={section.rows}>
          <OpenSetupRow />
          <SettingsFileRow />
        </SettingsCard>
      )
    case 'about':
      return <AboutSection rows={section.rows} />
    case 'notifications':
      return (
        <div className='flex flex-col gap-8'>
          <NotificationEvents rows={section.rows.filter(isEventRow)} />
          <SettingsCard rows={section.rows.filter((row) => !isEventRow(row))}>
            <TestNotificationRow />
          </SettingsCard>
        </div>
      )
    case 'orchestration':
      return <OrchestrationSection rows={section.rows} />
    case 'appearance':
      return (
        <div className='flex flex-col gap-8'>
          <SettingsCard rows={section.rows.filter((row) => row.field === 'themeFollowsSystem')} />
          <ThemePicker id='setting-theme' describedBy='setting-theme-label' />
          <SettingsCard
            rows={section.rows.filter((row) => row.field !== 'theme' && row.field !== 'themeFollowsSystem')}
          />
        </div>
      )
    case 'usage':
      return (
        <>
          <div className='rounded-sm border border-line'>
            <UsageList />
            <div className='border-t border-line p-2'>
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
        <div className='flex flex-col gap-8'>
          <SettingsCard rows={section.rows.filter((row) => !row.group)}>
            <SettingsRowFrame
              id='terminal-history'
              title={t`Clear terminal history`}
              description={t`Forget the commands run in Mood Code’s terminals, for all projects.`}
            >
              <ClearHistoryButton id='terminal-history' describedBy='terminal-history-description' scope={null} />
            </SettingsRowFrame>
          </SettingsCard>
          <SettingsCard rows={section.rows.filter((row) => row.group)} />
        </div>
      )
  }
}
