import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  brandColor,
  brandOf,
  cleanToolName,
  exitCodeOf,
  isLargeMessage,
  mcpServerName,
  prettyJson,
  runIcons,
  runParts,
  splitWork,
  toolCallInfo
} from '../tools.ts'

test('maps each CLI’s tool names to a kind', () => {
  const kinds = (names: Array<string>) => names.map((name) => toolCallInfo(name, '').kind)
  assert.deepEqual(kinds(['Bash', 'shell', 'Run', 'exec_command']), ['command', 'command', 'command', 'command'])
  assert.deepEqual(kinds(['Read', 'LS', 'List']), ['read', 'read', 'read'])
  assert.deepEqual(kinds(['Edit', 'MultiEdit', 'Write', 'edit', 'Patch', 'Delete', 'Move']), Array(7).fill('edit'))
  assert.deepEqual(kinds(['Grep', 'Glob', 'Search', 'Codesearch']), Array(4).fill('search'))
  assert.deepEqual(kinds(['WebFetch', 'Webfetch', 'Fetch', 'WebSearch', 'web_search']), Array(5).fill('web'))
  assert.deepEqual(kinds(['TodoWrite', 'Todowrite', 'update_plan', 'Task']), Array(4).fill('task'))
})

test('words a Claude.ai connector, a plugin server and a plain server', () => {
  const sentry = toolCallInfo('mcp__claude_ai_Sentry__search_issues', '{"query":"crash in login","limit":5}')
  assert.equal(sentry.kind, 'mcp')
  assert.equal(sentry.title, 'search issues')
  assert.deepEqual(sentry.server, { id: 'claude_ai_Sentry', name: 'Sentry', brand: 'sentry' })
  assert.equal(sentry.target, 'crash in login')
  assert.equal(mcpServerName('plugin_design_figma'), 'Figma')
  assert.equal(mcpServerName('claude_ai_Google_Calendar'), 'Google Calendar')
  assert.equal(mcpServerName('chrome-devtools'), 'Chrome DevTools')
  assert.equal(mcpServerName('mood-code'), 'Mood Code')
  assert.equal(toolCallInfo('mcp__github__create_pull_request', '').server?.name, 'GitHub')
})

test('falls back to a cleaned-up name for an unknown tool', () => {
  const unknown = toolCallInfo('ListMcpResourcesTool', 'x')
  assert.equal(unknown.kind, 'other')
  assert.equal(unknown.title, 'list mcp resources tool')
  assert.equal(cleanToolName('search_issues'), 'search issues')
})

test('matches brand logos by server name, else none', () => {
  assert.equal(brandOf('Sentry'), 'sentry')
  assert.equal(brandOf('google_drive_mcp'), 'googledrive')
  assert.equal(brandOf('chrome-devtools'), 'googlechrome')
  assert.equal(brandOf('Claude Docs'), 'claude')
  assert.equal(brandOf('Higgsfield'), null)
  assert.equal(brandColor('github', true), null)
  assert.equal(brandColor('github', false), '#181717')
})

test('counts a run in the order it ran, files once each', () => {
  const calls = [
    toolCallInfo('mcp__claude_ai_Sentry__search_issues', ''),
    toolCallInfo('Bash', 'ls'),
    toolCallInfo('Edit', '/a.ts'),
    toolCallInfo('Bash', 'pnpm test'),
    toolCallInfo('Edit', '/a.ts'),
    toolCallInfo('mcp__claude_ai_Sentry__get_issue_details', '')
  ]
  assert.deepEqual(
    runParts(calls).map(({ key, count, server }) => [key, count, server?.name ?? null]),
    [
      ['mcp', 2, 'Sentry'],
      ['command', 2, null],
      ['edit', 1, null]
    ]
  )
  assert.deepEqual(
    runIcons(calls).map((call) => call.server?.name ?? call.kind),
    ['Sentry', 'command', 'edit']
  )
})

test('counts reads without a path as separate files', () => {
  assert.deepEqual(runParts([toolCallInfo('Read', ''), toolCallInfo('Read', '')]), [
    { key: 'read', count: 2, server: null }
  ])
})

test('pretty-prints JSON output and leaves other text alone', () => {
  assert.equal(prettyJson('{"a":1}'), '{\n  "a": 1\n}')
  assert.equal(prettyJson(' [1] '), '[\n  1\n]')
  assert.equal(prettyJson('{not json'), '{not json')
  assert.equal(prettyJson('plain'), 'plain')
})

test('reads a command’s exit code from its output', () => {
  assert.equal(exitCodeOf('Error: Exit code 2\nboom'), '2')
  assert.equal(exitCodeOf('exit code: -1'), '-1')
  assert.equal(exitCodeOf('all good'), null)
})

test('isLargeMessage keeps tables, long lists and long text, not narration', () => {
  assert.equal(isLargeMessage('Now I will read the config.'), false)
  assert.equal(isLargeMessage('| a | b |\n|:---|---:|\n| 1 | 2 |'), true)
  assert.equal(isLargeMessage(Array.from({ length: 8 }, (_, i) => `- item ${i}`).join('\n')), true)
  assert.equal(isLargeMessage('x'.repeat(600)), true)
  assert.equal(isLargeMessage('a | b, then --- c'), false)
})

test('splitWork groups the items between open ones', () => {
  assert.deepEqual(
    splitWork([1, 2, 10, 3, 11], (n) => n >= 10),
    [
      { kind: 'fold', items: [1, 2] },
      { kind: 'open', item: 10 },
      { kind: 'fold', items: [3] },
      { kind: 'open', item: 11 }
    ]
  )
})
