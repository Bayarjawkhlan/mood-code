import { Pressable, View, useWindowDimensions } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { FallbackStep } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { MenuValue } from '@/features/jobs/form-parts'
import { moveStep } from '@/features/settings/changes'
import { accountOf, choosable, modelName, useAccountModels } from '@/features/settings/models'
import { Footnote } from '@/features/settings/rows'
import { ServerNotice, applyServerSetting, useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { useBusy } from '@/lib/use-busy'
import { useTheme } from '@/theme/use-theme'

const DEFAULT = 'default'
const MODEL = 'model:'

type ActProps = { icon: IconName; label: string; disabled?: boolean; onPress: () => void }

function Act({ icon, label, disabled = false, onPress }: ActProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        width: 44,
        height: 48,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.5 : 1
      })}
    >
      <Icon name={icon} size={17} color={disabled ? theme.textDisabled : theme.text} weight='medium' />
    </Pressable>
  )
}

export default function FallbackChainScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const isLarge = useWindowDimensions().fontScale >= 1.4
  const { connected, supported, settings } = useServerSettingsScreen()
  const [busy, run] = useBusy()
  const chain = settings?.agents?.fallback
  const steps = chain?.steps ?? []
  const { models } = useAccountModels(steps.map(({ providerId }) => providerId))

  const save = (next: FallbackStep[]) => {
    void Haptics.selectionAsync()
    run(() => applyServerSetting({ setting: 'fallbackChain', steps: next, seen: steps }))
  }

  const nameOf = (providerId: string) =>
    (settings && accountOf(settings, providerId)?.name) ?? t`An account that is gone`
  const skipped = (providerId: string) => {
    const account = settings && accountOf(settings, providerId)
    if (!account) return t`Removed on the computer, so it is skipped.`
    return account.state === 'disabled' ? t`Turned off on the computer, so it is skipped.` : null
  }

  const addable = chain?.addable ?? []
  const isFull = chain !== undefined && steps.length >= chain.max
  const max = chain?.max ?? 0

  return (
    <SettingsPage title={t`Fallback chain`}>
      <ServerNotice connected={connected} supported={supported} />
      {chain ? (
        <>
          <SectionHeader title={t`Tried in this order`} />
          <GroupCard>
            {steps.length === 0 ? (
              <Txt variant='meta' tone='secondary' style={{ padding: 16 }}>
                {t`No account yet. A thread stops at a usage limit, and can go on after the reset.`}
              </Txt>
            ) : (
              steps.map((step, index) => {
                const { providerId, model } = step
                const name = nameOf(providerId)
                const note = skipped(providerId)
                const setModel = (id: string) => {
                  const next = id === DEFAULT ? null : id.slice(MODEL.length)
                  if (next !== model) save(steps.map((other) => (other === step ? { providerId, model: next } : other)))
                }
                return (
                  <View key={providerId}>
                    <View
                      style={{
                        flexDirection: isLarge ? 'column' : 'row',
                        alignItems: isLarge ? 'stretch' : 'center',
                        paddingLeft: 16,
                        paddingRight: 6
                      }}
                    >
                      <View style={{ flex: isLarge ? undefined : 1, flexDirection: 'row', alignItems: 'center' }}>
                        <Txt mono tone='secondary' variant='meta' style={{ minWidth: 26, paddingRight: 6 }}>
                          {index + 1}
                        </Txt>
                        <View style={{ flex: 1, paddingVertical: 8 }}>
                          <Txt numberOfLines={2} tone={note === null ? 'primary' : 'secondary'}>
                            {name}
                          </Txt>
                          {note === null ? (
                            <MenuValue
                              flush
                              label={t`Model for ${name}`}
                              value={modelName(models, providerId, model) ?? t`Default model`}
                              options={[
                                { id: DEFAULT, label: t`Default model` },
                                ...choosable(models[providerId], model).map((option) => ({
                                  id: MODEL + option.id,
                                  label: option.name
                                }))
                              ]}
                              selected={model === null ? DEFAULT : MODEL + model}
                              onChoose={setModel}
                            />
                          ) : (
                            <Txt variant='caption' tone='secondary'>
                              {note}
                            </Txt>
                          )}
                        </View>
                      </View>
                      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
                        <Act
                          icon='arrowUp'
                          label={t`Move ${name} up`}
                          disabled={busy || index === 0}
                          onPress={() => save(moveStep(steps, index, -1))}
                        />
                        <Act
                          icon='arrowDown'
                          label={t`Move ${name} down`}
                          disabled={busy || index === steps.length - 1}
                          onPress={() => save(moveStep(steps, index, 1))}
                        />
                        <Act
                          icon='close'
                          label={t`Remove ${name}`}
                          disabled={busy}
                          onPress={() => save(steps.filter((other) => other !== step))}
                        />
                      </View>
                    </View>
                    <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 16 }} />
                  </View>
                )
              })
            )}
            {addable.length === 0 || isFull ? null : (
              <MenuView
                title={t`Add account`}
                colorScheme={theme.scheme}
                actions={addable.map((id) => ({ id, title: nameOf(id) }))}
                onPressAction={({ nativeEvent }) => save([...steps, { providerId: nativeEvent.event, model: null }])}
              >
                <View
                  accessible
                  accessibilityRole='button'
                  accessibilityLabel={t`Add account`}
                  style={{
                    minHeight: 48,
                    paddingHorizontal: 16,
                    paddingVertical: 8,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10
                  }}
                >
                  <Icon name='plus' size={15} color={theme.tint} weight='semibold' />
                  <Txt tone='tint'>{t`Add account`}</Txt>
                </View>
              </MenuView>
            )}
          </GroupCard>
          <Footnote>
            {isFull
              ? t`That is the most a chain can have: ${max} accounts.`
              : t`When a thread’s account hits its usage limit, the thread moves to the next account here that has room and goes on. A new thread whose account is used up starts on the first one.`}
          </Footnote>
        </>
      ) : null}
    </SettingsPage>
  )
}
