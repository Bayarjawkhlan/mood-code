import { Stack } from 'expo-router'

import { useTheme } from '@/theme/use-theme'

export default function SettingsLayout() {
  const theme = useTheme()
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background } }}>
      <Stack.Screen name='index' />
      <Stack.Screen name='environments' />
      <Stack.Screen name='notifications' />
      <Stack.Screen name='appearance' />
      <Stack.Screen name='keyboard' />
      <Stack.Screen name='microphone' />
      <Stack.Screen name='organization' />
      <Stack.Screen name='thread-behavior' />
      <Stack.Screen name='archived' />
      <Stack.Screen name='about' />
      <Stack.Screen name='licenses' />
    </Stack>
  )
}
