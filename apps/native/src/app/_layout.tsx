import { useEffect, useMemo } from 'react'

import { Appearance, useColorScheme } from 'react-native'

import { I18nProvider } from '@lingui/react'
import { useLingui } from '@lingui/react/macro'
import { useFonts } from 'expo-font'
import { useLocales } from 'expo-localization'
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { GestureHandlerRootView } from 'react-native-gesture-handler'

import { AlertBanner } from '@/components/alert-banner'
import { perDesktop } from '@/components/per-desktop'
import { initSession } from '@/connection/session'
import { usePushNotifications } from '@/features/push/use-push'
import { activateLanguage, i18n } from '@/locales/i18n'
import { useConnection } from '@/stores/connection'
import { FONTS, FONT_ASSETS } from '@/theme/fonts'
import type { Palette } from '@/theme/palette'
import { paletteFor } from '@/theme/themes'
import { ThemeFamilyContext } from '@/theme/use-theme'

// A link that starts the app on a pushed screen or a sheet still gets the drawer under it.
export const unstable_settings = { anchor: '(main)' }

void SplashScreen.preventAutoHideAsync()

async function bootstrap() {
  // Inline env check, not MOCK_DESKTOP: Metro only drops the mock from release bundles when it can fold this file's condition.
  if (process.env.EXPO_PUBLIC_MOCK_DESKTOP === '1') (await import('@/dev/mock-desktop')).installMockDesktop()
  await initSession()
}

let started = false

// `pair` is on screen while the computer changes. The drawer and Settings do this for their own screens.
const layout = perDesktop(
  '(main)',
  'settings',
  'pair',
  '(onboarding)/welcome',
  '(onboarding)/scan',
  'simulator/[deviceId]'
)

function AppStack({ theme }: { theme: Palette }) {
  const { t } = useLingui()
  usePushNotifications()

  const sheet = {
    presentation: 'formSheet' as const,
    sheetGrabberVisible: true,
    sheetAllowedDetents: [0.92],
    headerShown: false,
    contentStyle: { backgroundColor: theme.background }
  }

  return (
    <Stack
      screenLayout={layout}
      screenOptions={{
        contentStyle: { backgroundColor: theme.background },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        headerTintColor: theme.text,
        headerTitleStyle: { fontFamily: FONTS.semibold, color: theme.text }
      }}
    >
      <Stack.Screen name='(main)' options={{ headerShown: false }} />
      <Stack.Screen name='(onboarding)/welcome' options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen
        name='(onboarding)/scan'
        options={{ title: t`Scan QR code`, headerTransparent: true, headerTintColor: '#FFFFFF' }}
      />
      <Stack.Screen name='pair' options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name='new-thread' options={{ ...sheet, sheetAllowedDetents: [1] }} />
      <Stack.Screen name='settings' options={sheet} />
      <Stack.Screen name='thread/[threadId]/sub/[subThreadId]' options={{ headerShown: false }} />
      <Stack.Screen name='thread/[threadId]/files' options={{ headerShown: false }} />
      <Stack.Screen name='thread/[threadId]/file' options={{ headerShown: false }} />
      <Stack.Screen name='thread/[threadId]/changes' options={{ headerShown: false }} />
      <Stack.Screen name='thread/[threadId]/diff' options={{ headerShown: false }} />
      <Stack.Screen name='thread/[threadId]/commit' options={sheet} />
      <Stack.Screen name='thread/[threadId]/branches' options={sheet} />
      <Stack.Screen name='thread/[threadId]/rename' options={sheet} />
      <Stack.Screen name='thread/[threadId]/queued' options={sheet} />
      <Stack.Screen name='thread/[threadId]/note' options={sheet} />
      <Stack.Screen name='bot/[botId]/item' options={sheet} />
      <Stack.Screen name='bot/[botId]/trigger' options={sheet} />
      <Stack.Screen name='terminal/[terminalId]' options={{ headerShown: false }} />
      <Stack.Screen name='pull/index' options={{ headerShown: false }} />
      <Stack.Screen name='schedule/[scheduleId]' options={{ headerShown: false }} />
      <Stack.Screen name='pull/file' options={{ headerShown: false }} />
      <Stack.Screen name='pull/reply' options={sheet} />
      <Stack.Screen name='job/[jobId]/index' options={{ headerShown: false }} />
      <Stack.Screen name='job/[jobId]/diff' options={{ headerShown: false }} />
      <Stack.Screen name='job/[jobId]/report' options={{ headerShown: false }} />
      <Stack.Screen name='job/[jobId]/output' options={{ headerShown: false }} />
      <Stack.Screen name='job/[jobId]/look' options={sheet} />
      <Stack.Screen name='job/[jobId]/when' options={sheet} />
      <Stack.Screen name='job/[jobId]/ask' options={sheet} />
      <Stack.Screen name='job/[jobId]/edit' options={sheet} />
      <Stack.Screen name='new-job' options={sheet} />
      <Stack.Screen name='new-jobs' options={sheet} />
      <Stack.Screen name='job-factory' options={sheet} />
      <Stack.Screen name='jobs-merge' options={sheet} />
      <Stack.Screen name='issue/index' options={{ headerShown: false }} />
      <Stack.Screen name='automation-editor' options={{ ...sheet, sheetAllowedDetents: [1] }} />
      <Stack.Screen name='automation-templates' options={sheet} />
      <Stack.Screen name='automation-improvement' options={sheet} />
      <Stack.Screen name='thread/[threadId]/proposal' options={sheet} />
      <Stack.Screen name='add-project' options={sheet} />
      <Stack.Screen name='project/[projectId]/index' options={{ headerShown: false }} />
      <Stack.Screen name='project/[projectId]/name' options={sheet} />
      <Stack.Screen name='project/[projectId]/remove' options={sheet} />
      <Stack.Screen name='project/[projectId]/files' options={{ headerShown: false }} />
      <Stack.Screen name='project/[projectId]/file' options={{ headerShown: false }} />
      <Stack.Screen name='project/[projectId]/search' options={{ headerShown: false }} />
      <Stack.Screen name='project/[projectId]/worktrees' options={{ headerShown: false }} />
      <Stack.Screen name='simulator/[deviceId]' options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name='worktree' options={sheet} />
      <Stack.Screen name='search' options={{ headerShown: false }} />
      <Stack.Screen name='found/[threadId]' options={{ headerShown: false }} />
      <Stack.Screen name='sessions' options={{ headerShown: false }} />
      <Stack.Screen name='session/index' options={{ headerShown: false }} />
      <Stack.Screen name='session/import' options={sheet} />
    </Stack>
  )
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS)
  const ready = useConnection((state) => state.ready)
  const appearance = useConnection((state) => state.settings.appearance)
  const language = useConnection((state) => state.settings.language)
  const family = useConnection((state) => state.settings.theme)
  const systemLocales = useLocales()
  const scheme = useColorScheme()
  const theme = paletteFor(family, scheme === 'dark' ? 'dark' : 'light')

  useEffect(() => {
    if (started) return
    started = true
    void bootstrap()
  }, [])

  useEffect(() => {
    Appearance.setColorScheme(appearance === 'system' ? 'unspecified' : appearance)
  }, [appearance])

  useEffect(() => {
    activateLanguage(language)
  }, [language, systemLocales])

  const loaded = (fontsLoaded || fontError !== null) && ready
  useEffect(() => {
    if (loaded) void SplashScreen.hideAsync()
  }, [loaded])

  const navigationTheme = useMemo(() => {
    const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: theme.tint,
        background: theme.background,
        card: theme.background,
        text: theme.text,
        border: theme.separator
      }
    }
  }, [theme])

  if (!loaded) return null

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <I18nProvider i18n={i18n}>
        <ThemeFamilyContext value={family}>
          <ThemeProvider value={navigationTheme}>
            <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
            <AppStack theme={theme} />
            <AlertBanner />
          </ThemeProvider>
        </ThemeFamilyContext>
      </I18nProvider>
    </GestureHandlerRootView>
  )
}
