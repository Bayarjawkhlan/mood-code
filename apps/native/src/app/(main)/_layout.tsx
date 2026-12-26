import { useEffect, useState } from 'react'

import { useWindowDimensions } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { Redirect, usePathname } from 'expo-router'
import { Drawer, type DrawerNavigationOptions, getDrawerStatusFromState } from 'expo-router/drawer'
import type { Gesture } from 'react-native-gesture-handler'

import { perDesktop } from '@/components/per-desktop'
import { DrawerContent } from '@/features/drawer/drawer-content'
import { wasOpenedByPush } from '@/features/push/open'
import { openThread } from '@/lib/open-thread'
import { useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const layout = perDesktop('thread/[threadId]', 'bot/[botId]')

const START_PAGES = ['/', '/inbox', '/threads']

type GestureSetup = NonNullable<DrawerNavigationOptions['configureGestureHandler']>

// The drawer's own pan starts after 5 pt in both directions, which would take a thread row's left swipe and a
// horizontal scroll. Closed, it only answers a right swipe, and only once those had their chance.
const closedGesture: GestureSetup = (pan) => {
  // Expo Router types this as Gesture Handler 3's hook gesture, but the drawer still builds it with `Gesture.Pan()`.
  const builder = pan as unknown as ReturnType<typeof Gesture.Pan>
  builder.activeOffsetX([-10_000, 14]).failOffsetX(-10).failOffsetY([-14, 14])
  return pan
}

const openGesture: GestureSetup = (pan) => pan

// Only the first time the threads load after launch, not each time the phone reconnects.
let launchHandled = false

function useOpenLastThread() {
  const pathname = usePathname()
  const loaded = useThreads((state) => state.loaded)
  useEffect(() => {
    if (!loaded || launchHandled) return
    launchHandled = true
    const { openLastThread, lastThreadId } = useConnection.getState().settings
    const known = lastThreadId !== null && useThreads.getState().threads[lastThreadId] !== undefined
    // A deep link or a tap that came first keeps its screen.
    if (openLastThread && known && !wasOpenedByPush() && START_PAGES.includes(pathname)) openThread(lastThreadId)
  }, [loaded, pathname])
}

export default function MainDrawer() {
  const theme = useTheme()
  const { width } = useWindowDimensions()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const paired = useConnection((state) => state.desktops.length > 0)
  useOpenLastThread()

  if (!paired) return <Redirect href='/welcome' />

  return (
    <Drawer
      backBehavior='history'
      screenLayout={layout}
      drawerContent={(props) => <DrawerContent {...props} />}
      screenListeners={{
        state: ({ data }) => setOpen(getDrawerStatusFromState(data.state, 'closed') === 'open')
      }}
      screenOptions={{
        headerShown: false,
        drawerType: 'slide',
        drawerStyle: { width: Math.min(340, width * 0.86), backgroundColor: theme.rail },
        overlayColor: theme.scrim,
        overlayAccessibilityLabel: t`Close menu`,
        swipeEdgeWidth: width,
        configureGestureHandler: open ? openGesture : closedGesture,
        sceneStyle: { backgroundColor: theme.background }
      }}
    >
      <Drawer.Screen name='index' />
      <Drawer.Screen name='inbox' />
      <Drawer.Screen name='threads' />
      <Drawer.Screen name='jobs' />
      <Drawer.Screen name='schedules' />
      <Drawer.Screen name='pulls' />
      <Drawer.Screen name='issues' />
      <Drawer.Screen name='simulators' />
      <Drawer.Screen name='thread/[threadId]' />
      <Drawer.Screen name='bot/[botId]' />
    </Drawer>
  )
}
