import { useEffect, useState } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { File } from 'expo-file-system'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { inlinePage, withoutNetwork } from '@/features/previews/assets'
import { readBeside } from '@/features/previews/file-copy'
import { PreviewWebView } from '@/features/previews/web-view'

type Props = { projectId: string; path: string; file: File; isOnline: boolean }

export function PageViewer({ projectId, path, file, isOnline }: Props) {
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const [html, setHtml] = useState<string | null>(null)

  useEffect(() => {
    let isCurrent = true
    const read = async () => {
      const text = await file.text()
      return inlinePage(text, path, async (beside) => (await readBeside(projectId, beside))?.base64() ?? null).catch(
        () => text
      )
    }
    void read().then((page) => {
      if (isCurrent) setHtml(page)
    })
    return () => {
      isCurrent = false
    }
  }, [projectId, path, file])

  if (html === null) return <StateView loading message={t`Opening…`} />
  return (
    <View style={{ flex: 1, paddingTop: headerInset, paddingBottom: insets.bottom }}>
      <PreviewWebView
        // The rule on the network is part of the page, so a change of it needs a new one.
        key={String(isOnline)}
        source={{ html: isOnline ? html : withoutNetwork(html) }}
        originWhitelist={['*']}
        // A blocked page must not get out by leaving: only its own text and places in it load.
        onShouldStartLoadWithRequest={({ url, isTopFrame }) =>
          url.startsWith('about:') || (isOnline && isTopFrame === false)
        }
        setSupportMultipleWindows={false}
        incognito
        allowsInlineMediaPlayback
        style={{ flex: 1, backgroundColor: 'white' }}
      />
    </View>
  )
}

export function PdfViewer({ file }: { file: File }) {
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  return (
    <View style={{ flex: 1, paddingTop: headerInset, paddingBottom: insets.bottom }}>
      <PreviewWebView
        source={{ uri: file.uri }}
        originWhitelist={['file://*']}
        allowingReadAccessToURL={file.uri}
        onShouldStartLoadWithRequest={({ url }) => url.startsWith('file:')}
        style={{ flex: 1 }}
      />
    </View>
  )
}
