import { describe, expect, it } from 'vitest'
import { addHook, offCommand, parseHooks, removeHook, restoreHook, updateHook } from './hooks-form'

const CLAUDE = `${JSON.stringify(
  {
    model: 'opus',
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'a.sh', timeout: 10 }] }],
      Stop: [
        {
          hooks: [
            { type: 'command', command: 'b.sh' },
            { type: 'command', command: 'c.sh' }
          ]
        }
      ]
    }
  },
  null,
  2
)}\n`

const CURSOR = JSON.stringify({ version: 1, hooks: { stop: [{ command: 'done.sh', timeout: 5 }] } }, null, 2)

describe('hooks form', () => {
  it('lists Claude hooks with their matcher and timeout', () => {
    const rows = parseHooks(CLAUDE, 'claude') ?? []
    expect(rows.map((row) => [row.event, row.command, row.timeout, row.matcher])).toEqual([
      ['PreToolUse', 'a.sh', 10, 'Bash'],
      ['Stop', 'b.sh', null, null],
      ['Stop', 'c.sh', null, null]
    ])
  })

  it('returns null for text that is not a JSON object', () => {
    expect(parseHooks('{ broken', 'cursor')).toBeNull()
    expect(parseHooks('[]', 'cursor')).toBeNull()
    expect(parseHooks('', 'cursor')).toEqual([])
  })

  it('edits a command and timeout in place and keeps other settings', () => {
    const [row] = parseHooks(CURSOR, 'cursor') ?? []
    if (!row) throw new Error('no row')
    const edited = updateHook(CURSOR, row.locator, { command: 'other.sh', timeout: null })
    expect(JSON.parse(edited)).toEqual({ version: 1, hooks: { stop: [{ command: 'other.sh' }] } })
  })

  it('turns a hook off and back on to the same entry', () => {
    const rows = parseHooks(CLAUDE, 'claude') ?? []
    const first = rows[0]
    if (!first) throw new Error('no row')
    const removed = removeHook(CLAUDE, first.locator)
    if (!removed) throw new Error('not removed')
    expect(offCommand('claude', removed.entry)).toBe('a.sh')
    const after = JSON.parse(removed.text) as { model: string; hooks: Record<string, unknown> }
    expect(after.model).toBe('opus')
    expect(after.hooks.PreToolUse).toBeUndefined()
    const restored = restoreHook(removed.text, 'claude', 'PreToolUse', removed.entry)
    expect(parseHooks(restored, 'claude')?.find((row) => row.event === 'PreToolUse')).toMatchObject({
      command: 'a.sh',
      matcher: 'Bash',
      timeout: 10
    })
  })

  it('removes one hook of a group and keeps its siblings', () => {
    const stop = (parseHooks(CLAUDE, 'claude') ?? []).filter((row) => row.event === 'Stop')
    const second = stop[1]
    if (!second) throw new Error('no row')
    const removed = removeHook(CLAUDE, second.locator)
    expect(parseHooks(removed?.text ?? '', 'claude')?.map((row) => row.command)).toEqual(['a.sh', 'b.sh'])
  })

  it('adds a hook in each format', () => {
    expect(JSON.parse(addHook('', 'copilot', 'agentStop', 'say done', 10))).toEqual({
      version: 1,
      hooks: { agentStop: [{ type: 'command', bash: 'say done', timeoutSec: 10 }] }
    })
    expect(parseHooks(addHook('{}', 'antigravity', 'Stop', 'say done', null), 'antigravity')).toMatchObject([
      { event: 'Stop', command: 'say done' }
    ])
    expect(parseHooks(addHook(CLAUDE, 'claude', 'SessionStart', 'hi.sh', null), 'claude')).toHaveLength(4)
  })
})
