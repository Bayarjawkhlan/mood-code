import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '@/features/settings/store'
import { listenToFrame } from '@/features/user-plugins/bridge'
import { HTML_SANDBOX } from '../constants'
import { readPageMessage } from '../page-message'
import type { PageMessage } from '../page-message'
import { pageTheme, threadPageSrc } from '../utils'

type PageFrameProps = {
  path: string
  version: number
  title: string
  height: number
  canScroll: boolean
  isVisible: boolean
  onMessage: (message: PageMessage) => void
}

export const PageFrame = ({ path, version, title, height, canScroll, isVisible, onMessage }: PageFrameProps) => {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const onMessageRef = useRef(onMessage)
  const themeId = useSettings((state) => state.theme)
  const themes = useSettings((state) => state.userThemes)
  const pluginThemes = useSettings((state) => state.pluginThemes)
  const theme = useMemo(
    () => pageTheme(),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read from the app's CSS, which these settings change
    [themeId, themes, pluginThemes]
  )
  // A new theme goes to the open page as a message, so what the person did in it stays.
  const [src] = useState(() => threadPageSrc(path, version, theme))
  const [isLoaded, setLoaded] = useState(false)

  useEffect(() => {
    onMessageRef.current = onMessage
  })

  useEffect(() => {
    const frame = frameRef.current?.contentWindow
    if (!frame) return
    return listenToFrame(frame, (event) => {
      const message = readPageMessage(event.data)
      if (message) onMessageRef.current(message)
    })
  }, [])

  useEffect(() => {
    // The page's origin is opaque, so no target origin can name it.
    if (isLoaded) frameRef.current?.contentWindow?.postMessage({ moodPage: 1, theme, canScroll }, '*')
  }, [theme, canScroll, isLoaded])

  return (
    <iframe
      ref={frameRef}
      data-page-frame
      src={src}
      title={title}
      sandbox={HTML_SANDBOX}
      referrerPolicy='no-referrer'
      onLoad={() => setLoaded(true)}
      className='block w-full border-0'
      style={{ height, visibility: isVisible ? undefined : 'hidden' }}
    />
  )
}
