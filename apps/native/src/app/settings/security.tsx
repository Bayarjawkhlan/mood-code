import { useLingui } from '@lingui/react/macro'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { setSettings } from '@/connection/session'
import type { IdentityAsk } from '@/connection/storage'
import { confirmIdentity, useHasLock } from '@/features/security/confirm-identity'
import { ASK_LABELS } from '@/features/security/labels'
import { ChoiceRow, Footnote, Notice } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { useConnection } from '@/stores/connection'

const CHOICES: readonly IdentityAsk[] = ['always', 'fiveMinutes', 'never']

export default function SecurityScreen() {
  const { t } = useLingui()
  const ask = useConnection((state) => state.settings.identityAsk)
  const locked = useHasLock()

  const descriptions: Record<IdentityAsk, string> = {
    always: t`Before each risky action.`,
    fiveMinutes: t`One check covers the next 5 minutes.`,
    never: t`Anyone who holds this unlocked phone can do everything.`
  }

  const choose = async (next: IdentityAsk) => {
    if (next === 'never' && !(await confirmIdentity(t`Stop asking for Face ID or passcode`, { force: true }))) return
    setSettings({ identityAsk: next })
  }

  return (
    <SettingsPage title={t`Security`}>
      {locked === false ? (
        <Notice
          title={t`This phone has no lock`}
          message={t`Without a passcode there is nothing to check, so risky actions go ahead. Set one in the phone’s own settings.`}
        />
      ) : null}
      <SectionHeader title={t`Ask for Face ID or passcode`} />
      <GroupCard>
        {CHOICES.map((choice, index) => (
          <ChoiceRow
            key={choice}
            label={t(ASK_LABELS[choice])}
            description={descriptions[choice]}
            selected={ask === choice}
            separator={index < CHOICES.length - 1}
            onSelect={() => void choose(choice)}
          />
        ))}
      </GroupCard>
      <Footnote>
        {t`Asked before opening a terminal, allowing Full access for new threads, merging a pull request and discarding a file.`}
      </Footnote>
    </SettingsPage>
  )
}
