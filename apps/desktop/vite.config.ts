import { lingui } from '@lingui/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { defineConfig } from 'vite'

const host = process.env.TAURI_DEV_HOST

const gitCommit = () => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

export default defineConfig(({ command }) => ({
  define: {
    __BUILD_COMMIT__: JSON.stringify(command === 'serve' ? 'dev' : gitCommit()),
    __BUILD_DATE__: JSON.stringify(command === 'serve' ? 'dev' : new Date().toISOString())
  },
  // The router plugin must run before the React plugin.
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    // An explicit path, so tools that load this file from the repo root (knip) find the Lingui config.
    lingui({ macroTransform: true, configPath: path.resolve(import.meta.dirname, 'lingui.config.ts') }),
    tailwindcss()
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
    // `packages/viewers` has the phone's React, which Expo pins to another version.
    dedupe: ['react', 'react-dom']
  },
  build: {
    rollupOptions: {
      input: ['index.html', 'pill.html'].map((page) => path.resolve(import.meta.dirname, page))
    }
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- an empty TAURI_DEV_HOST means no host
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] }
  }
}))
