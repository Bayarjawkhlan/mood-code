import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import * as Haptics from 'expo-haptics'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { FULL_SWIPES, type FullSwipe, SWIPE_ACTIONS } from '@/connection/row-settings'
import { setSettings } from '@/connection/session'
import { MenuValue, Setting } from '@/features/jobs/form-parts'
import { Footnote } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { chooseSwipe } from '@/features/threads/swipes'
import { useConnection } from '@/stores/connection'

const LABELS: Record<FullSwipe | 'snooze', MessageDescriptor> = {
  settle: msg`Settle`,
  snooze: msg`Snooze`,
  read: msg`Mark as read or unread`,
  pin: msg`Pin or unpin`,
  none: msg`Nothing`
}

export default function SwipesScreen() {
  const { t } = useLingui()
  const swipeFirst = useConnection((state) => state.settings.swipeFirst)
  const swipeSecond = useConnection((state) => state.settings.swipeSecond)
  const swipeFull = useConnection((state) => state.settings.swipeFull)
  const settings = { swipeFirst, swipeSecond, swipeFull }

  const menu = <T extends keyof typeof LABELS>(
    label: string,
    options: readonly T[],
    selected: T,
    onChoose: (action: T) => void
  ) => (
    <MenuValue
      label={label}
      value={t(LABELS[selected])}
      options={options.map((id) => ({ id, label: t(LABELS[id]) }))}
      selected={selected}
      onChoose={(id) => {
        const action = options.find((option) => option === id)
        if (!action || action === selected) return
        void Haptics.selectionAsync()
        onChoose(action)
      }}
    />
  )

  return (
    <SettingsPage title={t`Swipes`}>
      <SectionHeader title={t`Swipe a thread to the left`} />
      <GroupCard>
        <Setting
          label={t`First button`}
          separator
          trailing={menu(t`First button`, SWIPE_ACTIONS, swipeFirst, (action) =>
            setSettings(chooseSwipe(settings, 'swipeFirst', action))
          )}
        />
        <Setting
          label={t`Second button`}
          separator
          trailing={menu(t`Second button`, SWIPE_ACTIONS, swipeSecond, (action) =>
            setSettings(chooseSwipe(settings, 'swipeSecond', action))
          )}
        />
        <Setting
          label={t`Swipe all the way`}
          trailing={menu(t`Swipe all the way`, FULL_SWIPES, swipeFull, (action) => setSettings({ swipeFull: action }))}
        />
      </GroupCard>
      <Footnote>
        {t`In the Inbox, Settle and Mark as read change places, because a thread leaves it once it is read. A settled thread can only be restored. A swipe to the right opens the menu.`}
      </Footnote>
    </SettingsPage>
  )
}
