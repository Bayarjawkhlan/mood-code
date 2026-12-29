// `.po` catalogs are compiled by @lingui/metro-transformer (metro.config.js).
declare module '*.po' {
  import type { Messages } from '@lingui/core'

  export const messages: Messages
}

declare module '*.css'
