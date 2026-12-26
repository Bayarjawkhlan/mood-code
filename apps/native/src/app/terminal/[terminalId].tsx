import { type ComponentType, type Ref, useEffect, useMemo, useRef, useState } from 'react'

import { Alert, KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview'

import { Icon, type IconName } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { listenTerminal } from '@/connection/sync'
import { type TerminalMessage, terminalHtml } from '@/features/terminal/terminal-html'
import { heldAct } from '@/lib/ask-first'
import { TERMINAL_FONT_SIZE } from '@/lib/text-size'
import { i18n } from '@/locales/i18n'
import { useConnection } from '@/stores/connection'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type WebViewHandle = { injectJavaScript: (script: string) => void }

// The package types its class with props `WebViewProps & undefined`, which collapses to never under strict TS.
const TerminalWebView = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>

// Key names (Esc, Tab, Ctrl) stay untranslated; `spoken` is what a screen reader says for an icon key.
type Key = { label: string; spoken?: MessageDescriptor; icon?: IconName; data?: string; action?: 'ctrl' | 'hide' }

const KEYS: Key[] = [
  { label: 'Esc', data: '\x1b' },
  { label: 'Tab', data: '\t' },
  { label: 'Ctrl', action: 'ctrl' },
  { label: 'Up', spoken: msg`Up`, icon: 'arrowUp', data: '\x1b[A' },
  { label: 'Down', spoken: msg`Down`, icon: 'arrowDown', data: '\x1b[B' },
  { label: 'Left', spoken: msg`Left`, icon: 'arrowLeft', data: '\x1b[D' },
  { label: 'Right', spoken: msg`Right`, icon: 'arrowRight', data: '\x1b[C' },
  { label: '|', data: '|' },
  { label: '~', data: '~' },
  { label: '/', data: '/' },
  { label: '-', data: '-' },
  { label: 'Hide keyboard', spoken: msg`Hide keyboard`, icon: 'keyboardDown', action: 'hide' }
]

function withCtrl(data: string) {
  if (data.length !== 1) return data
  const code = data.toUpperCase().charCodeAt(0)
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64)
  if (data === ' ') return '\x00'
  return data
}

export default function TerminalScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { terminalId, title, projectName } = useLocalSearchParams<{
    terminalId: string
    title?: string
    projectName?: string
  }>()
  const web = useRef<WebViewHandle>(null)
  const ready = useRef(false)
  const pending = useRef<string[]>([])
  const ctrlRef = useRef(false)
  const [ctrl, setCtrl] = useState(false)
  const [exited, setExited] = useState<number | null | undefined>(undefined)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const fontSize = useConnection((state) => state.settings.terminalFontSize) ?? TERMINAL_FONT_SIZE.default
  const html = useMemo(() => terminalHtml(theme.terminal, fontSize), [theme.terminal, fontSize])

  const write = (data: string) => {
    if (!ready.current) {
      pending.current.push(data)
      return
    }
    web.current?.injectJavaScript(`window.moodTerminal.write(${JSON.stringify(data)});true;`)
  }

  useEffect(
    () =>
      listenTerminal(terminalId, {
        output: write,
        exited: (code) => {
          setExited(code)
          const note = code === null ? i18n._(msg`process exited`) : i18n._(msg`process exited with code ${code}`)
          write(`\r\n\x1b[2m[${note}]\x1b[0m\r\n`)
        }
      }),
    [terminalId]
  )

  const send = (data: string) => {
    if (exited !== undefined) return
    void request({ type: 'terminalInput', terminalId, data }).catch(() => undefined)
  }

  const setLatch = (value: boolean) => {
    ctrlRef.current = value
    setCtrl(value)
  }

  const onMessage = (event: WebViewMessageEvent) => {
    let message: TerminalMessage
    try {
      message = JSON.parse(event.nativeEvent.data) as TerminalMessage
    } catch {
      return
    }
    switch (message.type) {
      case 'ready':
        ready.current = true
        for (const data of pending.current.splice(0)) write(data)
        void request({ type: 'terminalResize', terminalId, cols: message.cols, rows: message.rows }).catch(
          () => undefined
        )
        return
      case 'resize':
        void request({ type: 'terminalResize', terminalId, cols: message.cols, rows: message.rows }).catch(
          () => undefined
        )
        return
      case 'input':
        if (ctrlRef.current) {
          setLatch(false)
          send(withCtrl(message.data))
          return
        }
        send(message.data)
        return
    }
  }

  const press = (key: Key) => {
    if (key.action === 'ctrl') setLatch(!ctrl)
    else if (key.action === 'hide') web.current?.injectJavaScript('window.moodTerminal.blur();true;')
    else if (key.data) {
      send(ctrl ? withCtrl(key.data) : key.data)
      if (ctrl) setLatch(false)
    }
  }

  const close = () =>
    Alert.alert(t`Close this terminal?`, t`The shell on the desktop stops.`, [
      { text: t`Cancel`, style: 'cancel' },
      {
        text: t`Close`,
        style: 'destructive',
        onPress: heldAct(
          () =>
            void request({ type: 'terminalClose', terminalId })
              .then(() => router.back())
              .catch((error: unknown) => Alert.alert(t`Could not close it`, errorMessage(error)))
        )
      }
    ])

  return (
    <View style={{ flex: 1, backgroundColor: theme.terminal.background }}>
      <KeyboardAvoidingView
        behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, paddingTop: headerInset }}
      >
        <TerminalWebView
          ref={web}
          source={{ html }}
          originWhitelist={['about:blank']}
          onMessage={onMessage}
          javaScriptEnabled
          keyboardDisplayRequiresUserAction={false}
          hideKeyboardAccessoryView
          scrollEnabled={false}
          bounces={false}
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior='never'
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={(navigation) => navigation.url === 'about:blank'}
          style={{ flex: 1, backgroundColor: theme.terminal.background }}
        />
        {!connected || exited !== undefined ? (
          <View style={{ paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.surfaceGroup }}>
            <Txt variant='caption' tone='secondary'>
              {exited !== undefined
                ? t`This shell has exited.`
                : t`Offline. Input resumes when the desktop reconnects.`}
            </Txt>
          </View>
        ) : null}
        <View
          style={{
            borderTopWidth: 0.5,
            borderTopColor: theme.separator,
            backgroundColor: theme.surfaceGroup,
            paddingBottom: insets.bottom > 0 ? 4 : 0
          }}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps='always'
            contentContainerStyle={{ padding: 6, gap: 6 }}
          >
            {KEYS.map((key) => {
              const active = key.action === 'ctrl' && ctrl
              return (
                <Pressable
                  key={key.label}
                  onPress={() => press(key)}
                  accessibilityRole='button'
                  accessibilityLabel={key.spoken ? t(key.spoken) : key.label}
                  accessibilityState={key.action === 'ctrl' ? { selected: ctrl } : undefined}
                  style={({ pressed }) => ({
                    minWidth: 44,
                    height: 36,
                    paddingHorizontal: 10,
                    borderRadius: RADIUS,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: active ? theme.tint : pressed ? theme.selected : theme.background
                  })}
                >
                  {key.icon ? (
                    <Icon name={key.icon} size={15} color={active ? theme.onTint : theme.text} weight='medium' />
                  ) : (
                    <Txt variant='meta' mono color={active ? theme.onTint : theme.text}>
                      {key.label}
                    </Txt>
                  )}
                </Pressable>
              )
            })}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
      <ScreenHeader
        title={title ?? t`Terminal`}
        subtitle={projectName}
        right={
          <Pressable onPress={close} hitSlop={8} accessibilityRole='button'>
            <Txt weight='semibold' tone='danger'>
              <Trans>Close</Trans>
            </Txt>
          </Pressable>
        }
      />
    </View>
  )
}
