import { useLingui } from '@lingui/react/macro'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { setSettings } from '@/connection/session'
import { ChoiceRow, Footnote } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { useConnection } from '@/stores/connection'

export default function KeyboardScreen() {
  const { t } = useLingui()
  const returnKey = useConnection((state) => state.settings.returnKey)

  return (
    <SettingsPage title={t`Keyboard`}>
      <SectionHeader title={t`Return key`} />
      <GroupCard>
        <ChoiceRow
          label={t`Send message`}
          description={t`Return sends the message.`}
          selected={returnKey === 'send'}
          separator
          onSelect={() => setSettings({ returnKey: 'send' })}
        />
        <ChoiceRow
          label={t`Insert new line`}
          description={t`Return inserts a new line. The send button sends the message.`}
          selected={returnKey === 'newline'}
          onSelect={() => setSettings({ returnKey: 'newline' })}
        />
      </GroupCard>
      <Footnote>
        {t`Applies to the composer, with a hardware keyboard too. The phone cannot tell Shift-Return from Return, so Send message has no key for a new line.`}
      </Footnote>
    </SettingsPage>
  )
}
