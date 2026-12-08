import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// packages/protocol is left out: its *.test.ts files run under node --test.
const app = (name: string) => ({
  resolve: { alias: { '@': fileURLToPath(new URL(`./apps/${name}/src`, import.meta.url)) } },
  test: { name, root: `./apps/${name}`, include: ['src/**/*.test.{ts,tsx}'] }
})

export default defineConfig({
  test: { projects: [app('desktop'), app('native'), app('web')] }
})
