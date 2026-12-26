import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as fixtures from '../generated/fixtures.ts'
import type { ThreadSummary } from '../index.ts'

for (const name of ['commands', 'results', 'events', 'envelopes', 'handshake'] as const) {
  test(`generated ${name} fixtures match fixtures/${name}.json`, () => {
    const json: unknown = JSON.parse(readFileSync(new URL(`../../fixtures/${name}.json`, import.meta.url), 'utf8'))
    assert.deepEqual(fixtures[name], json, 'run `pnpm --filter @mood-code/protocol gen`')
  })
}

test('every command fixture has a result fixture of the same type', () => {
  const answered = new Set(fixtures.results.map((result) => result.type))
  const missing = fixtures.commands.map((command) => command.type).filter((type) => !answered.has(type))
  assert.deepEqual(missing, [])
})

test('file changes name paths relative to the project', () => {
  const changed = fixtures.events.find((event) => event.type === 'filesChanged')
  assert.ok(changed)
  assert.ok(changed.paths.every((path) => !path.startsWith('/')))
})

test('a thread summary carries the turn sub-thread counts, never more running than started', () => {
  const listed = fixtures.results.flatMap((result): Array<ThreadSummary> =>
    result.type === 'listThreads' ? result.threads : []
  )
  const counted = listed.filter((thread) => thread.turnSubThreads !== undefined)
  assert.ok(counted.length > 0)
  for (const { turnSubThreads } of counted)
    assert.ok(turnSubThreads && turnSubThreads.running <= turnSubThreads.started)
  assert.ok(
    listed.some((thread) => thread.turnSubThreads === undefined),
    'older desktops leave it out'
  )
})
