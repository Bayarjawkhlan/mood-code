import { expect, it } from 'vitest'
import rust from '../../../src-tauri/src/connections/slack/mod.rs?raw'
import { SLACK_SCOPES, slackCreateUrl, slackManifest } from './slack-manifest'

it('asks Slack for exactly what Rust checks for', () => {
  const list = /const SCOPES: [^=]+= \[([^\]]+)\]/.exec(rust)?.[1] ?? ''
  expect([...list.matchAll(/"([^"]+)"/g)].map(([, scope]) => scope)).toEqual(SLACK_SCOPES)
})

it('fills in the manifest on Slack’s page', () => {
  const filled = new URL(slackCreateUrl()).searchParams.get('manifest_json') ?? ''
  expect(JSON.parse(filled)).toEqual(JSON.parse(slackManifest()))
})
