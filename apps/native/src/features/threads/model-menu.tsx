import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { ModelPick, ProviderView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Icon } from '@/components/icon'
import { MenuLabel } from '@/components/menu-label'
import { ProviderMark } from '@/components/provider-mark'
import { Txt } from '@/components/text'
import type { Translate } from '@/locales/i18n'
import { useTheme } from '@/theme/use-theme'

const EFFORTS: Record<string, MessageDescriptor> = {
  minimal: msg`Minimal`,
  low: msg`Low`,
  medium: msg`Medium`,
  high: msg`High`,
  xhigh: msg`Extra high`,
  max: msg`Max`
}

const MODEL = 'model:'
const EFFORT = 'effort:'
const DEFAULT = '-'
const USUAL = 'usual'

function effortLabel(t: Translate, effort: string) {
  const known = EFFORTS[effort]
  return known ? t(known) : effort
}

function selectedModel(providers: readonly ProviderView[], pick: ModelPick | null) {
  const provider = providers.find((candidate) => candidate.id === pick?.providerId)
  return { provider, model: provider?.models.find((candidate) => candidate.id === pick?.model) }
}

function modelLabel(t: Translate, providers: readonly ProviderView[], pick: ModelPick) {
  const { model } = selectedModel(providers, pick)
  const name = model?.name ?? pick.model ?? t(msg`Default model`)
  if (pick.effort === null) return name
  const effort = effortLabel(t, pick.effort)
  return t(msg`${name} · ${effort}`)
}

type Props = {
  providers: readonly ProviderView[]
  // Null is the usual choice, which only a menu with `usual` offers.
  pick: ModelPick | null
  onPick: (pick: ModelPick) => void
  usual?: { label: string; onPick: () => void }
  title?: string
  quiet?: boolean
}

export function ModelMenu({ providers, pick, onPick, usual, title, quiet = false }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const { provider, model } = selectedModel(providers, pick)
  const efforts = model?.efforts ?? []

  const actions: MenuAction[] = [
    ...(usual ? [{ id: USUAL, title: usual.label, state: pick === null ? ('on' as const) : ('off' as const) }] : []),
    ...providers.map((candidate, providerIndex): MenuAction => ({
      id: `provider:${providerIndex}`,
      title: candidate.name,
      displayInline: true,
      subactions: [
        {
          id: `${MODEL}${providerIndex}:${DEFAULT}`,
          title: t`Default model`,
          state: candidate.id === pick?.providerId && pick.model === null ? 'on' : 'off'
        },
        ...candidate.models.map((option, modelIndex): MenuAction => ({
          id: `${MODEL}${providerIndex}:${modelIndex}`,
          title: option.name,
          state: candidate.id === pick?.providerId && option.id === pick.model ? 'on' : 'off'
        }))
      ]
    }))
  ]
  if (pick !== null && efforts.length > 0) {
    actions.push({
      id: 'effort',
      title: t`Effort`,
      subactions: [
        { id: `${EFFORT}${DEFAULT}`, title: t`Default effort`, state: pick.effort === null ? 'on' : 'off' },
        ...efforts.map((effort): MenuAction => ({
          id: `${EFFORT}${effort}`,
          title: effortLabel(t, effort),
          state: effort === pick.effort ? 'on' : 'off'
        }))
      ]
    })
  }

  const choose = (event: string) => {
    if (event === USUAL) {
      usual?.onPick()
    } else if (event.startsWith(EFFORT)) {
      if (pick === null) return
      const effort = event.slice(EFFORT.length)
      onPick({ ...pick, effort: effort === DEFAULT ? null : effort })
    } else if (event.startsWith(MODEL)) {
      const [providerIndex = '', modelIndex = ''] = event.slice(MODEL.length).split(':')
      const chosenProvider = providers[Number(providerIndex)]
      if (!chosenProvider) return
      const chosenModel = modelIndex === DEFAULT ? null : (chosenProvider.models[Number(modelIndex)] ?? null)
      const effort = pick?.effort ?? null
      const keepEffort = effort !== null && chosenModel?.efforts.includes(effort) === true
      onPick({ providerId: chosenProvider.id, model: chosenModel?.id ?? null, effort: keepEffort ? effort : null })
    } else {
      return
    }
    void Haptics.selectionAsync()
  }

  const label = pick === null ? (usual?.label ?? t`Default model`) : modelLabel(t, providers, pick)
  const mark = pick === null ? null : <ProviderMark agent={provider?.agent ?? pick.providerId} size={14} />

  return (
    <MenuView
      title={title ?? t`Model`}
      actions={actions}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
      colorScheme={theme.scheme}
    >
      {quiet ? (
        <MenuLabel leading={mark} text={label} accessibilityLabel={t`Model and effort`} />
      ) : (
        <View
          accessible
          accessibilityRole='button'
          accessibilityLabel={t`Model and effort`}
          accessibilityValue={{ text: label }}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            height: 34,
            paddingHorizontal: 8,
            maxWidth: 210
          }}
        >
          {mark}
          <Txt variant='meta' weight='medium' numberOfLines={1} style={{ flexShrink: 1 }}>
            {label}
          </Txt>
          <Icon name='chevronDown' size={10} color={theme.textSecondary} weight='semibold' />
        </View>
      )}
    </MenuView>
  )
}
