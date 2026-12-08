import { defineConfig } from '@lingui/cli'
import type { LinguiConfig } from '@lingui/conf'

// i18n:check extracts into a copy of the catalogs so it can compare without touching them.
const catalogs = process.env.LINGUI_CATALOGS ?? '<rootDir>/src/locales'

export default defineConfig({
  sourceLocale: 'en',
  locales: ['en', 'de'],
  fallbackLocales: { default: 'en' },
  catalogs: [{ path: `${catalogs}/{locale}/messages`, include: ['<rootDir>/src'] }]
}) satisfies LinguiConfig
