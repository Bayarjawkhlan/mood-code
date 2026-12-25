import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { AddRow } from '@/features/jobs/form-parts'
import { Footnote } from '@/features/settings/rows'
import { ServerNotice, applyServerSetting, useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { presetText } from '@/features/settings/snooze-text'
import { useBusy } from '@/lib/use-busy'
import { useTheme } from '@/theme/use-theme'

export default function SnoozeOptionsScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  const [busy, run] = useBusy()
  const snooze = settings?.agents?.snooze
  const presets = snooze?.presets ?? []
  const isLast = presets.length === 1

  return (
    <SettingsPage title={t`Snooze options`}>
      <ServerNotice connected={connected} supported={supported} />
      {snooze ? (
        <>
          <SectionHeader title={t`In every snooze menu`} />
          <GroupCard>
            {presets.map((preset, index) => {
              const text = presetText(t, preset)
              return (
                <View key={text}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: 6 }}>
                    <Pressable
                      onPress={() =>
                        router.push({ pathname: '/settings/snooze-option', params: { index: String(index) } })
                      }
                      accessibilityRole='button'
                      accessibilityHint={t`Changes this option`}
                      style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 50,
                        justifyContent: 'center',
                        paddingLeft: 16,
                        paddingVertical: 10,
                        opacity: pressed ? 0.5 : 1
                      })}
                    >
                      <Txt>{text}</Txt>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        run(() =>
                          applyServerSetting({
                            setting: 'snoozePresets',
                            presets: presets.filter((other) => other !== preset),
                            seen: presets
                          })
                        )
                      }
                      disabled={busy || isLast}
                      accessibilityRole='button'
                      accessibilityLabel={t`Remove ${text}`}
                      accessibilityState={{ disabled: busy || isLast }}
                      style={({ pressed }) => ({
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: pressed ? 0.5 : 1
                      })}
                    >
                      <Icon name='close' size={16} color={isLast ? theme.textDisabled : theme.text} weight='medium' />
                    </Pressable>
                  </View>
                  <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 16 }} />
                </View>
              )
            })}
            {presets.length < snooze.max ? (
              <AddRow label={t`Add option`} onPress={() => router.push('/settings/snooze-option')} />
            ) : null}
          </GroupCard>
          <Footnote>
            {t`The menus show the soonest first, on the computer and on this phone. A weekday means the next one after today. One option always stays.`}
          </Footnote>
        </>
      ) : null}
    </SettingsPage>
  )
}
