import { lingui } from '@lingui/vite-plugin'
import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// packages/protocol is left out: its *.test.ts files run under node --test.
const app = (name: string) => ({
  resolve: { alias: { '@': fileURLToPath(new URL(`./apps/${name}/src`, import.meta.url)) } },
  test: { name, root: `./apps/${name}`, include: ['src/**/*.test.{ts,tsx}'] }
})

// Metro compiles the native app's Lingui macros with Babel; Vitest needs the plugin to do the same.
const native = {
  ...app('native'),
  plugins: [
    lingui({
      macroTransform: true,
      configPath: fileURLToPath(new URL('./apps/native/lingui.config.ts', import.meta.url))
    })
  ]
}

export default defineConfig({
  test: {
    projects: [
      app('desktop'),
      native,
      app('web'),
      { test: { name: 'numbers', root: './packages/numbers', include: ['*.test.ts'] } }
    ]
  }
})
