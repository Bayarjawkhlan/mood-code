import { describe, expect, it } from 'vitest'
import { joinCommand, parseEnvLines, splitCommand } from './command-line'

describe('splitCommand', () => {
  it('splits words and keeps quoted spaces', () => {
    expect(splitCommand('goose acp')).toEqual(['goose', 'acp'])
    expect(splitCommand('  "/Applications/My Agent/bin/agent"  --acp --name \'a b\'')).toEqual([
      '/Applications/My Agent/bin/agent',
      '--acp',
      '--name',
      'a b'
    ])
    expect(splitCommand('agent --flag ""')).toEqual(['agent', '--flag', ''])
    expect(splitCommand('a\\ b "x\\"y"')).toEqual(['a b', 'x"y'])
  })

  it('refuses an unclosed quote', () => {
    expect(splitCommand('agent "acp')).toBeNull()
  })

  it('round-trips through joinCommand', () => {
    const words = ['/opt/My Agent/agent', 'acp', "it's", '']
    expect(splitCommand(joinCommand(words))).toEqual(words)
  })
})

describe('parseEnvLines', () => {
  it('reads KEY=value lines and skips blanks and comments', () => {
    expect(parseEnvLines('# keys\nAPI_KEY=abc\n\nexport BASE_URL="https://x"\nEMPTY=')).toEqual({
      ok: true,
      vars: [
        { name: 'API_KEY', value: 'abc' },
        { name: 'BASE_URL', value: 'https://x' },
        { name: 'EMPTY', value: '' }
      ]
    })
  })

  it('names the first bad line', () => {
    expect(parseEnvLines('GOOD=1\nnot a var')).toEqual({ ok: false, line: 'not a var' })
  })
})
