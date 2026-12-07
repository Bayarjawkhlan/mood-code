import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import * as fixtures from '../generated/fixtures.ts'

for (const name of ['commands', 'results', 'events', 'envelopes', 'handshake'] as const) {
  test(`generated ${name} fixtures match fixtures/${name}.json`, () => {
    const json: unknown = JSON.parse(readFileSync(new URL(`../../fixtures/${name}.json`, import.meta.url), 'utf8'))
    assert.deepEqual(fixtures[name], json, 'run `pnpm --filter @mood-code/protocol gen`')
  })
}
