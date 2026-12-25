import { Stack } from 'expo-router'

import { perDesktop } from '@/components/per-desktop'
import { useTheme } from '@/theme/use-theme'

// Usage and Environments also open straight from the drawer; Back then leads to Settings.
export const unstable_settings = { anchor: 'index' }

const layout = perDesktop()

export default function SettingsLayout() {
  const theme = useTheme()
  return (
    <Stack
      screenLayout={layout}
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background } }}
    >
      <Stack.Screen name='index' />
      <Stack.Screen name='environments' />
      <Stack.Screen name='notifications' />
      <Stack.Screen name='security' />
      <Stack.Screen name='appearance' />
      <Stack.Screen name='language' />
      <Stack.Screen name='keyboard' />
      <Stack.Screen name='microphone' />
      <Stack.Screen name='organization' />
      <Stack.Screen name='thread-rows' />
      <Stack.Screen name='swipes' />
      <Stack.Screen name='thread-behavior' />
      <Stack.Screen name='archived' />
      <Stack.Screen name='provider-accounts' />
      <Stack.Screen name='account-models' />
      <Stack.Screen name='new-threads' />
      <Stack.Screen name='default-model' />
      <Stack.Screen name='worktrees' />
      <Stack.Screen name='source-control' />
      <Stack.Screen name='worktree-rules' />
      <Stack.Screen name='agent-behavior' />
      <Stack.Screen name='sub-threads' />
      <Stack.Screen name='helper' />
      <Stack.Screen name='fallback-chain' />
      <Stack.Screen name='snooze-options' />
      <Stack.Screen name='snooze-option' />
      <Stack.Screen name='maintenance' />
      <Stack.Screen name='usage' />
      <Stack.Screen name='about' />
      <Stack.Screen name='licenses' />
    </Stack>
  )
}
