import { useLingui } from '@lingui/react/macro'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { setSettings } from '@/connection/session'
import type { SettledSection, ThreadGrouping, ThreadSorting } from '@/connection/storage'
import { ChoiceRow, Footnote } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { useConnection } from '@/stores/connection'

export default function OrganizationScreen() {
  const { t } = useLingui()
  const grouping = useConnection((state) => state.settings.threadGrouping)
  const sorting = useConnection((state) => state.settings.threadSorting)
  const settled = useConnection((state) => state.settings.settledSection)

  const groupings: { value: ThreadGrouping; label: string; description: string }[] = [
    { value: 'none', label: t`One list`, description: t`Every thread in one list, pinned ones first.` },
    { value: 'project', label: t`By project`, description: t`A heading for each project.` }
  ]
  const sortings: { value: ThreadSorting; label: string }[] = [
    { value: 'activity', label: t`Last activity` },
    { value: 'title', label: t`Title` }
  ]
  const settledOptions: { value: SettledSection; label: string; description: string }[] = [
    { value: 'collapsed', label: t`Collapsed`, description: t`A Settled row you tap to open.` },
    { value: 'expanded', label: t`Expanded`, description: t`Settled threads always show under the others.` },
    { value: 'hidden', label: t`Hidden`, description: t`Settled threads show only when you search.` }
  ]

  return (
    <SettingsPage title={t`Organization`}>
      <SectionHeader title={t`Group threads`} />
      <GroupCard>
        {groupings.map((option, index) => (
          <ChoiceRow
            key={option.value}
            label={option.label}
            description={option.description}
            selected={grouping === option.value}
            separator={index < groupings.length - 1}
            onSelect={() => setSettings({ threadGrouping: option.value })}
          />
        ))}
      </GroupCard>

      <SectionHeader title={t`Sort threads by`} />
      <GroupCard>
        {sortings.map((option, index) => (
          <ChoiceRow
            key={option.value}
            label={option.label}
            selected={sorting === option.value}
            separator={index < sortings.length - 1}
            onSelect={() => setSettings({ threadSorting: option.value })}
          />
        ))}
      </GroupCard>

      <SectionHeader title={t`Settled section`} />
      <GroupCard>
        {settledOptions.map((option, index) => (
          <ChoiceRow
            key={option.value}
            label={option.label}
            description={option.description}
            selected={settled === option.value}
            separator={index < settledOptions.length - 1}
            onSelect={() => setSettings({ settledSection: option.value })}
          />
        ))}
      </GroupCard>
      <Footnote>{t`These change only this phone’s list. The desktop keeps its own order.`}</Footnote>
    </SettingsPage>
  )
}
