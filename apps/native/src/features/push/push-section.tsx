import { useState } from 'react'

import { Alert, Linking, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_PUSH } from '@mood-code/protocol'

import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { setSettings } from '@/connection/session'
import { CAN_PUSH, askPermission } from '@/features/push/notifications'
import { syncPush, turnPushOff } from '@/features/push/register'
import { Footnote, Notice, SwitchRow } from '@/features/settings/rows'
import { useBusy } from '@/lib/use-busy'
import { useActiveDesktop, useCapability, useConnection } from '@/stores/connection'
import { usePush } from '@/stores/push'

export function PushSection() {
  const { t } = useLingui()
  const wanted = useConnection((state) => state.settings.push)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const supported = useCapability(CAPABILITY_PUSH)
  const machine = useActiveDesktop()?.machineName ?? 'Mood Code'
  const { permission, error, registeredWith } = usePush()
  const [busy, run] = useBusy()
  // The native switch moves by itself, so a turned down question needs a fresh one.
  const [asked, setAsked] = useState(0)

  if (!CAN_PUSH) return null

  const openPhoneSettings = () => void Linking.openSettings()

  const turnOn = async () => {
    const answer = permission === 'refused' ? 'refused' : await askPermission()
    usePush.setState({ permission: answer })
    if (answer === 'granted') {
      setSettings({ push: true })
      return
    }
    Alert.alert(
      t`Notifications are turned off for Mood Code`,
      t`Allow them in the phone’s own settings, then turn this on again.`,
      [
        { text: t`Cancel`, style: 'cancel' },
        { text: t`Open settings`, onPress: openPhoneSettings }
      ]
    )
  }

  const change = (on: boolean) => {
    if (!on) {
      turnPushOff()
      return
    }
    setAsked((count) => count + 1)
    Alert.alert(
      t`Notify you while the app is closed?`,
      t`Your computer then sends a short text such as “A thread needs you” through Expo and Apple or Google. They see when it is sent, to which phone, and your computer’s internet address. They never see which thread, project or computer it is about.`,
      [
        { text: t`Cancel`, style: 'cancel' },
        { text: t`Continue`, onPress: () => run(turnOn) }
      ]
    )
  }

  const refused = wanted && permission === 'refused'
  const status = (() => {
    if (!wanted) return t`Off. Nothing arrives while Mood Code is closed.`
    if (refused) return t`The phone does not allow them.`
    if (!connected) return t`${machine} hears about a change once it is connected.`
    if (!supported) return t`${machine} runs a Mood Code that cannot send them yet. Update it.`
    if (error !== null) return t`${machine} could not be set up.`
    if (registeredWith === null) return t`Setting up ${machine}…`
    return t`On for ${machine}.`
  })()

  return (
    <>
      <SectionHeader title={t`While the app is closed`} />
      <GroupCard>
        <SwitchRow
          key={`${asked}`}
          icon='bell'
          label={t`Notifications`}
          description={status}
          value={wanted}
          disabled={busy}
          separator={refused || (wanted && error !== null)}
          onChange={change}
        />
        {refused ? (
          <GroupRow icon='settings' label={t`Open the phone’s settings`} chevron onPress={openPhoneSettings} />
        ) : wanted && error !== null ? (
          <GroupRow icon='refresh' label={t`Try again`} onPress={() => void syncPush()} />
        ) : null}
      </GroupCard>
      {wanted && error !== null && !refused ? (
        <View style={{ paddingTop: 4 }}>
          <Notice title={t`What went wrong`} message={error} />
        </View>
      ) : null}
      <Footnote>
        {t`For the events above. They never say which thread it is. Each paired computer is set up when the phone connects to it.`}
      </Footnote>
    </>
  )
}
