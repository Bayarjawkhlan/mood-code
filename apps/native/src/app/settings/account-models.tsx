import { Alert, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { AccountModelChange, AccountModelView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { useLocalSearchParams } from 'expo-router'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { accountOf, useAccountModels } from '@/features/settings/models'
import { Footnote } from '@/features/settings/rows'
import { ServerNotice, useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { useBusy } from '@/lib/use-busy'
import { useTheme } from '@/theme/use-theme'

type RowProps = {
  model: AccountModelView
  isFirst: boolean
  isLast: boolean
  disabled: boolean
  onChange: (change: AccountModelChange) => void
}

function ModelRow({ model, isFirst, isLast, disabled, onChange }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const { name, favorite, hidden, custom } = model
  const marks = [favorite ? t`Favorite` : null, hidden ? t`Hidden` : null, custom ? t`Added by you` : null]
  const about = marks.filter(Boolean).join(' · ')
  const attributes = { disabled }
  const actions: MenuAction[] = [
    favorite
      ? { id: 'favorite', title: t`Remove from favorites`, image: 'star.slash', attributes }
      : { id: 'favorite', title: t`Add to favorites`, image: 'star', attributes },
    hidden
      ? { id: 'hidden', title: t`Show in menus`, image: 'eye', attributes }
      : { id: 'hidden', title: t`Hide in menus`, image: 'eye.slash', attributes },
    { id: 'moveUp', title: t`Move up`, image: 'arrow.up', attributes: { disabled: disabled || isFirst } },
    { id: 'moveDown', title: t`Move down`, image: 'arrow.down', attributes: { disabled: disabled || isLast } }
  ]
  const run = (id: string) => {
    if (id === 'favorite') onChange({ type: 'favorite', favorite: !favorite })
    if (id === 'hidden') onChange({ type: 'hidden', hidden: !hidden })
    if (id === 'moveUp' || id === 'moveDown') onChange({ type: id })
  }
  return (
    <View>
      <MenuView
        title={name}
        actions={actions}
        colorScheme={theme.scheme}
        onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
      >
        <View
          accessible
          accessibilityRole='button'
          accessibilityLabel={[name, about].filter(Boolean).join(', ')}
          style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 }}
        >
          <View style={{ flex: 1, paddingVertical: 10, gap: 1 }}>
            <Txt numberOfLines={2} tone={hidden ? 'tertiary' : 'primary'}>
              {name}
            </Txt>
            {about ? (
              <Txt variant='caption' tone='secondary'>
                {about}
              </Txt>
            ) : null}
          </View>
          {favorite ? <Icon name='star' size={14} color={theme.warning} /> : null}
          <Icon name='ellipsis' size={16} color={theme.textSecondary} />
        </View>
      </MenuView>
      {isLast ? null : <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 16 }} />}
    </View>
  )
}

export default function AccountModelsScreen() {
  const { t } = useLingui()
  const { providerId } = useLocalSearchParams<{ providerId: string }>()
  const { connected, supported, settings } = useServerSettingsScreen()
  const { models, error, load, put } = useAccountModels([providerId])
  const [busy, run] = useBusy()
  const list = models[providerId]
  const name = settings ? (accountOf(settings, providerId)?.name ?? t`Models`) : t`Models`

  const change = (model: string, next: AccountModelChange) =>
    run(async () => {
      void Haptics.selectionAsync()
      try {
        put(providerId, (await request({ type: 'setAccountModel', providerId, model, change: next })).models)
      } catch (failure) {
        Alert.alert(t`Could not change the model`, errorMessage(failure))
        // A move whose answer got lost may be done already.
        await load()
      }
    })

  return (
    <SettingsPage title={name}>
      <ServerNotice connected={connected} supported={supported} />
      {settings && !list ? (
        <View style={{ height: 260 }}>
          <StateView
            loading={error === null}
            title={error === null ? undefined : t`Could not load the models`}
            message={error ?? t`Loading the models…`}
            action={error === null ? undefined : { label: t`Try again`, onPress: () => run(load) }}
          />
        </View>
      ) : null}
      {settings && list ? (
        <>
          <SectionHeader title={t`Models`} />
          <GroupCard>
            {list.map((model, index) => (
              <ModelRow
                key={model.id}
                model={model}
                isFirst={index === 0}
                isLast={index === list.length - 1}
                disabled={busy}
                onChange={(next) => change(model.id, next)}
              />
            ))}
          </GroupCard>
          <Footnote>
            {t`Tap a model to change it. Favorites come first in the model menus, and hidden ones are left out.`}
          </Footnote>
        </>
      ) : null}
    </SettingsPage>
  )
}
