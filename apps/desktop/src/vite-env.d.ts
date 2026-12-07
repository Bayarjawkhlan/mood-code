/// <reference types="vite/client" />

// Set by `define` in vite.config.ts; 'dev' under the dev server.
declare const __BUILD_COMMIT__: string
declare const __BUILD_DATE__: string

declare module '*.po' {
  import type { Messages } from '@lingui/core'
  export const messages: Messages
}
