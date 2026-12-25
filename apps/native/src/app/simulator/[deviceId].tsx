import { useCallback, useEffect, useState } from 'react'

import { KeyboardAvoidingView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_SIMULATORS } from '@mood-code/protocol'
import { Redirect, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { confirmShutDown, loadSimulators } from '@/features/simulators/actions'
import { ControlBar, SIDES, type Sharpness, type Typing } from '@/features/simulators/control-bar'
import { DeviceView } from '@/features/simulators/device-view'
import { STATE_LABELS } from '@/features/simulators/labels'
import { StatusStrip } from '@/features/simulators/status-strip'
import { TypingBar } from '@/features/simulators/typing-bar'
import { useInputs } from '@/features/simulators/use-inputs'
import { useWatch } from '@/features/simulators/use-watch'
import { elapsed } from '@/lib/time'
import { useAppShown } from '@/lib/use-app-shown'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useNow } from '@/lib/use-now'
import { useActiveDesktop, useConnection, useKnownCapability } from '@/stores/connection'
import { useSimulators } from '@/stores/simulators'
import { useTheme } from '@/theme/use-theme'

const USERS_CHECK_MS = 15_000

function Starting({ name }: { name: string }) {
  const { t } = useLingui()
  const [since] = useState(() => Date.now())
  const now = useNow(1000)
  const time = elapsed(t, since, now)
  return (
    <StateView
      loading
      title={t`Starting ${name}`}
      message={t`This often takes a minute, and the first time some minutes. You can leave this page. The computer keeps starting it.`}
    >
      <Txt variant='meta' tone='secondary' mono>
        {time}
      </Txt>
    </StateView>
  )
}

export default function SimulatorScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { t } = useLingui()
  const { deviceId } = useLocalSearchParams<{ deviceId: string }>()
  const supported = useKnownCapability(CAPABILITY_SIMULATORS)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const desktopId = useActiveDesktop()?.id
  const device = useSimulators((state) => state.devices?.find(({ id }) => id === deviceId))
  const isLoaded = useSimulators((state) => state.devices !== null)
  const listError = useSimulators((state) => state.error)
  const shown = useAppShown()
  const keyboard = useKeyboardVisible()
  const [firstDesktopId] = useState(desktopId)
  const [isOpen, setOpen] = useState(false)
  const [openError, setOpenError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [typing, setTyping] = useState<Typing>(null)
  const [zoom, setZoom] = useState<1 | 2>(1)
  const [sharpness, setSharpness] = useState<Sharpness>('normal')

  const name = device?.name ?? t`Simulator`
  const isKnown = device !== undefined
  const { watch, again } = useWatch(deviceId, connected && shown && isOpen, SIDES[sharpness])
  const isLive = watch.phase === 'live'
  const { queue, problem, send, dropRest, clearProblem } = useInputs(deviceId, isLive)

  useEffect(() => {
    if (connected && shown) void loadSimulators()
  }, [connected, shown])

  // Which agents use the device comes with no event.
  useEffect(() => {
    if (!isLive) return
    const timer = setInterval(() => void loadSimulators(), USERS_CHECK_MS)
    return () => clearInterval(timer)
  }, [isLive])

  useEffect(() => {
    if (!connected || !isKnown || isOpen) return
    let current = true
    const open = async () => {
      const isBooted = useSimulators.getState().devices?.some(({ id, state }) => id === deviceId && state === 'booted')
      try {
        // After a device was shut down the list may still call it running.
        const mustOpen = attempt > 0 || !isBooted
        if (mustOpen) await request({ type: 'openSimulator', deviceId })
        if (current) setOpen(true)
        if (mustOpen) await loadSimulators()
      } catch (error) {
        if (current) setOpenError(errorMessage(error))
      }
    }
    void open()
    return () => {
      current = false
    }
  }, [connected, isKnown, isOpen, deviceId, attempt])

  const hasEnded = watch.phase === 'ended'
  useEffect(() => {
    if (hasEnded) void loadSimulators()
  }, [hasEnded])

  const startAgain = useCallback(() => {
    setOpenError(null)
    setOpen(false)
    setAttempt((count) => count + 1)
  }, [])

  if (desktopId !== firstDesktopId || !supported) return <Redirect href='/' />

  const { picture } = watch
  const canInput = isLive && device?.takesInput === true
  const users = device?.usedBy?.map((user) => user.name).join(', ') ?? null

  const body = () => {
    if (!device && !isLoaded && listError === null) return <StateView loading message={t`Loading the simulators…`} />
    if (!device)
      return (
        <StateView
          title={t`This simulator is gone`}
          message={listError ?? t`It is no longer on the computer.`}
          action={{ label: t`Try again`, onPress: () => void loadSimulators() }}
        />
      )
    if (openError !== null)
      return (
        <StateView
          title={t`Could not start ${name}`}
          message={openError}
          action={{ label: t`Try again`, onPress: startAgain }}
        />
      )
    if (!isOpen) return connected ? <Starting name={name} /> : <StateView message={t`Waiting for the desktop…`} />
    const ended = watch.phase === 'ended' ? watch : null
    if (!picture && !ended) return <StateView loading message={t`Waiting for the first picture…`} />
    const wasShutDown = ended?.reason === 'shutDown'
    const end = ended ? (
      <View
        pointerEvents='box-none'
        style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, justifyContent: 'center', padding: 28 }}
      >
        <View
          style={{
            padding: 22,
            alignItems: 'center',
            gap: 8,
            borderRadius: 14,
            backgroundColor: theme.background,
            boxShadow: theme.shadow
          }}
        >
          <Txt weight='semibold' style={{ textAlign: 'center' }}>
            {wasShutDown ? t`${name} was shut down` : t`The pictures stopped`}
          </Txt>
          {ended.message ? (
            <Txt variant='meta' tone='secondary' selectable style={{ textAlign: 'center' }}>
              {ended.message}
            </Txt>
          ) : null}
          <Button
            label={wasShutDown ? t`Start it again` : t`Watch again`}
            kind='primary'
            onPress={wasShutDown ? startAgain : again}
          />
        </View>
      </View>
    ) : null
    if (!picture) return <View style={{ flex: 1 }}>{end}</View>
    return (
      <DeviceView
        key={zoom}
        device={device}
        picture={picture}
        zoom={zoom}
        dimmed={ended !== null}
        canTouch={canInput}
        queue={queue}
        onInput={send}
      >
        {end}
      </DeviceView>
    )
  }

  const quiet = (() => {
    if (!picture || hasEnded) return null
    if (watch.phase === 'starting') return t`Waiting for a new picture…`
    if (device?.takesInput === false) return t`This device only shows its screen. It takes no taps from here.`
    return zoom === 1 ? t`Tap or swipe on the picture.` : t`Move the picture with two fingers.`
  })()
  // The list hears of the start only when it is read again.
  const isStarting = connected && !isOpen && openError === null && device?.state === 'shutdown'
  const state = isStarting ? 'booting' : (device?.state ?? 'unknown')
  const subtitle = device ? [device.runtime, t(STATE_LABELS[state])].filter(Boolean).join(' · ') : undefined

  return (
    <KeyboardAvoidingView
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.background }}
    >
      <View style={{ flex: 1, paddingTop: headerInset + 10 }}>
        <OfflineBanner />
        <View style={{ flex: 1 }}>{body()}</View>
        {isOpen && device ? (
          <View style={{ paddingBottom: keyboard ? 0 : Math.max(insets.bottom - 8, 8) }}>
            <StatusStrip
              queue={queue}
              problem={problem}
              heardAt={watch.heardAt}
              isLive={isLive}
              quiet={quiet}
              users={users}
              onDropRest={dropRest}
              onClearProblem={clearProblem}
            />
            {typing && canInput ? (
              <TypingBar key={typing} typing={typing} onSend={send} onClose={() => setTyping(null)} />
            ) : (
              <ControlBar
                platform={device.platform}
                canInput={canInput}
                canShutDown={connected && !hasEnded}
                typing={typing}
                zoom={zoom}
                sharpness={sharpness}
                onKey={(key) => send({ type: 'key', key })}
                onTyping={setTyping}
                onZoom={setZoom}
                onSharpness={setSharpness}
                onShutDown={() => confirmShutDown(device)}
              />
            )}
          </View>
        ) : null}
      </View>
      <ScreenHeader title={name} subtitle={subtitle} />
    </KeyboardAvoidingView>
  )
}
