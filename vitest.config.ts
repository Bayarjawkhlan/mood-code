import { lingui } from '@lingui/vite-plugin'
import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// packages/protocol is left out: its *.test.ts files run under node --test.
const app = (name: string) => ({
  resolve: { alias: { '@': fileURLToPath(new URL(`./apps/${name}/src`, import.meta.url)) } },
  test: { name, root: `./apps/${name}`, include: ['src/**/*.test.{ts,tsx}'] }
})

// Vite and Metro compile the apps' Lingui macros and catalogs; Vitest needs the plugin to do the same.
const withLingui = (name: string) => ({
  ...app(name),
  plugins: [
    lingui({
      macroTransform: true,
      configPath: fileURLToPath(new URL(`./apps/${name}/lingui.config.ts`, import.meta.url))
    })
  ]
})

export default defineConfig({
  test: {
    projects: [
      withLingui('desktop'),
      withLingui('native'),
      app('web'),
      { test: { name: 'numbers', root: './packages/numbers', include: ['*.test.ts'] } },
      { test: { name: 'viewers', root: './packages/viewers', include: ['src/**/*.test.ts'] } }
    ]
  }
})
