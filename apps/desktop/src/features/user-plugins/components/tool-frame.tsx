import { Trans } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useGit } from '@/features/git/store'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { answerMessage, eventMessage, frameName, listenToFrame, pingMessage, readMessage } from '../bridge'
import type { ToolTab } from '../contributions'
import { callHost, frameContext, frameTheme } from '../host'
import { markTool } from '../loading'
import { pluginFileUrl } from '../url'

// Longer than the wait for the window's network block in user_plugins/lockdown.rs.
const READY_TIMEOUT_MS = 12_000
// A loop often starts only after the first answers, so the page is asked a little after it has loaded.
const PING_DELAY_MS = 1_500

type ToolFrameProps = { tab: ToolTab; location: ActiveLocation | null }

export const ToolFrame = ({ tab, location }: ToolFrameProps) => {
  const { title, id } = tab.tool
  const [isStopped, setIsStopped] = useState(tab.plugin.stuckTools.includes(id))
  if (!isStopped) return <LoadedToolFrame tab={tab} location={location} />
  return (
    <Empty className='justify-start gap-2 p-4 pt-8'>
      <EmptyHeader>
        <EmptyTitle className='text-[13px]'>
          <Trans>{title} stopped responding last time</Trans>
        </EmptyTitle>
        <EmptyDescription className='text-[12px]'>
          <Trans>It was not loaded, so it cannot stop Mood Code again.</Trans>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size='xs' variant='secondary' onClick={() => setIsStopped(false)}>
          <Trans>Load</Trans>
        </Button>
      </EmptyContent>
    </Empty>
  )
}

const LoadedToolFrame = ({ tab, location }: ToolFrameProps) => {
  const { plugin, tool } = tab
  const frameRef = useRef<HTMLIFrameElement>(null)
  const locationRef = useRef(location)
  const [attempt, setAttempt] = useState(0)
  const [isLate, setIsLate] = useState(false)
  const [isMarked, setIsMarked] = useState(false)
  const pingTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const themeId = useSettings((state) => state.theme)
  const themes = useSettings((state) => state.userThemes)
  const pluginThemes = useSettings((state) => state.pluginThemes)
  const interfaceFont = useSettings((state) => state.interfaceFontFamily)
  const codeFont = useSettings((state) => state.codeFontFamily)
  const theme = useMemo(
    () => frameTheme(),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read from the page's CSS, which these settings change
    [themeId, themes, pluginThemes, interfaceFont, codeFont]
  )

  const { id, name } = plugin
  const { id: toolId } = tool
  useEffect(() => {
    let isCurrent = true
    void markTool(id, toolId, true).then(() => {
      if (isCurrent) setIsMarked(true)
    })
    return () => {
      isCurrent = false
      clearTimeout(pingTimer.current)
      setIsMarked(false)
      void markTool(id, toolId, false)
    }
  }, [id, toolId, attempt])

  useEffect(() => {
    const frame = frameRef.current?.contentWindow
    if (!frame) return
    // The frame's origin is opaque, so no target origin can name it; the reply holds only its own answers.
    const send = (message: unknown) => frame.postMessage(message, '*')
    const timer = setTimeout(() => setIsLate(true), READY_TIMEOUT_MS)
    const stop = listenToFrame(frame, (event) => {
      const message = readMessage(event.data)
      if (message === null) return
      if (message.type === 'ready') {
        clearTimeout(timer)
        setIsLate(false)
        return
      }
      if (message.type === 'pong') {
        void markTool(id, toolId, false)
        return
      }
      if (message.type === 'refused') {
        send(answerMessage(message.id, { ok: false, error: 'The call is not valid or is larger than 1 MB.' }))
        return
      }
      callHost({ id, name }, locationRef.current, message.call, message.args).then(
        (value) => send(answerMessage(message.id, { ok: true, value })),
        (error: unknown) =>
          send(answerMessage(message.id, { ok: false, error: error instanceof Error ? error.message : String(error) }))
      )
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [id, name, toolId, attempt, isMarked])

  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage(eventMessage('theme', theme), '*')
  }, [theme])

  useEffect(() => {
    locationRef.current = location
    let last = ''
    const tell = () => {
      const context = frameContext(location)
      const text = JSON.stringify(context)
      if (text === last) return
      last = text
      frameRef.current?.contentWindow?.postMessage(eventMessage('context', context), '*')
    }
    tell()
    const stops = [useWorkspace.subscribe(tell), useGit.subscribe(tell), useSettings.subscribe(tell)]
    return () => stops.forEach((stop) => stop())
  }, [location])

  return (
    <div className='relative flex min-h-0 flex-1 flex-col'>
      {isLate ? (
        <Empty className='absolute inset-0 justify-start gap-2 bg-sidebar p-4 pt-8'>
          <EmptyHeader>
            <EmptyTitle className='text-[13px]'>
              <Trans>{name} did not answer</Trans>
            </EmptyTitle>
            <EmptyDescription className='text-[12px]'>
              <Trans>Its page could not be loaded.</Trans>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              size='xs'
              variant='secondary'
              onClick={() => {
                setIsLate(false)
                setAttempt((count) => count + 1)
              }}
            >
              <Trans>Reload</Trans>
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}
      {isMarked ? (
        <iframe
          key={attempt}
          ref={frameRef}
          name={frameName(theme)}
          src={pluginFileUrl(id, tool.entry)}
          title={tool.title}
          sandbox='allow-scripts'
          allow=''
          referrerPolicy='no-referrer'
          className='min-h-0 w-full flex-1 border-0'
          style={{ colorScheme: theme.kind }}
          onLoad={() => {
            clearTimeout(pingTimer.current)
            pingTimer.current = setTimeout(
              () => frameRef.current?.contentWindow?.postMessage(pingMessage(attempt), '*'),
              PING_DELAY_MS
            )
          }}
        />
      ) : null}
    </div>
  )
}
