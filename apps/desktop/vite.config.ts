import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { lingui } from '@lingui/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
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
    lingui({ macroTransform: true }),
    tailwindcss()
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') }
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] }
  }
}))
