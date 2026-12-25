import { Alert, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { type AccountActionKind, CAPABILITY_AGENT_SETTINGS, type ProviderAccountView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'

import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { Footnote } from '@/features/settings/rows'
import { ServerNotice, useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { heldAct } from '@/lib/ask-first'
import { useActiveDesktop, useCapability } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

type CardProps = { account: ProviderAccountView; machine: string; hasModels: boolean; separator: boolean }

function AccountCard({ account, machine, hasModels, separator }: CardProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const name = account.name

  const status = (() => {
    switch (account.state) {
      case 'authenticated':
        return t`Signed in.`
      case 'notSignedIn':
        return t`Not signed in.`
      case 'notInstalled':
        return t`Not installed on the desktop.`
      case 'disabled':
        return t`Turned off on the desktop.`
      case 'checking':
        return t`Checking…`
    }
  })()
  const details = [account.email, account.plan].filter((part) => part !== null && part !== undefined).join(' · ')

  const run = async (action: AccountActionKind) => {
    try {
      await request({ type: 'accountAction', providerId: account.id, action })
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      if (action === 'signIn')
        Alert.alert(
          t`Sign-in opened on ${machine}`,
          t`Finish signing in to ${name} on the desktop: a terminal tab there runs the sign-in, which may open its browser.`
        )
    } catch (error) {
      Alert.alert(action === 'signIn' ? t`Could not start the sign-in` : t`Could not sign out`, errorMessage(error))
    }
  }

  const signOut = () =>
    Alert.alert(
      t`Sign out of ${name}?`,
      t`New threads on ${machine} cannot use this account until it signs in again.`,
      [
        { text: t`Cancel`, style: 'cancel' },
        { text: t`Sign out`, style: 'destructive', onPress: heldAct(() => void run('signOut')) }
      ]
    )

  return (
    <View style={separator ? { borderBottomWidth: 0.5, borderBottomColor: theme.separator } : undefined}>
      <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, gap: 4 }}>
        <Txt weight='medium'>{account.name}</Txt>
        <Txt variant='meta' tone='secondary'>
          {status}
        </Txt>
        {details ? (
          <Txt variant='meta' tone='secondary'>
            {details}
          </Txt>
        ) : null}
      </View>
      {hasModels ? (
        <GroupRow
          icon='sparkles'
          label={t`Models`}
          chevron
          onPress={() => router.push({ pathname: '/settings/account-models', params: { providerId: account.id } })}
        />
      ) : null}
      {account.canSignIn ? <GroupRow icon='person' label={t`Sign in`} onPress={() => void run('signIn')} /> : null}
      {account.canSignOut ? <GroupRow icon='signOut' label={t`Sign out`} destructive onPress={signOut} /> : null}
    </View>
  )
}

export default function ProviderAccountsScreen() {
  const { t } = useLingui()
  const desktop = useActiveDesktop()
  const { connected, supported, settings } = useServerSettingsScreen()
  const hasModels = useCapability(CAPABILITY_AGENT_SETTINGS)
  // Settings show only while connected, so a desktop is always there; the brand covers the moment it is not.
  const machine = desktop?.machineName ?? 'Mood Code'

  return (
    <SettingsPage title={t`Provider accounts`}>
      <ServerNotice connected={connected} supported={supported} />
      {settings ? (
        <>
          <SectionHeader title={machine} />
          <GroupCard>
            {settings.accounts.map((account, index) => (
              <AccountCard
                key={account.id}
                account={account}
                machine={machine}
                hasModels={hasModels}
                separator={index < settings.accounts.length - 1}
              />
            ))}
          </GroupCard>
          <Footnote>
            {t`Signing in runs the provider’s own sign-in on the desktop, which may need its browser. Emails stay hidden on the phone.`}
          </Footnote>
        </>
      ) : null}
    </SettingsPage>
  )
}
