import type { ComponentType } from 'react'

import { WebView, type WebViewProps } from 'react-native-webview'

// The package types its class with props `WebViewProps & undefined`, which collapses to never under strict TS.
export const PreviewWebView = WebView as unknown as ComponentType<WebViewProps>
