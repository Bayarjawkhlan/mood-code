import { describe, expect, it } from 'vitest'
import { isManualOnly, setManualOnly } from './front-matter'

const SKILL = '---\nname: app-icon\ndescription: Make an icon\n---\n\n# App Icon\n'

describe('manual only', () => {
  it('reads the flag from the front matter only', () => {
    expect(isManualOnly(SKILL)).toBe(false)
    expect(isManualOnly('---\nname: a\ndisable-model-invocation: true\n---\n')).toBe(true)
    expect(isManualOnly('# Body\ndisable-model-invocation: true\n')).toBe(false)
  })

  it('adds and removes the flag without touching the rest', () => {
    const manual = setManualOnly(SKILL, true)
    expect(manual).toBe(
      '---\nname: app-icon\ndescription: Make an icon\ndisable-model-invocation: true\n---\n\n# App Icon\n'
    )
    expect(isManualOnly(manual)).toBe(true)
    expect(setManualOnly(manual, false)).toBe(SKILL)
    expect(setManualOnly(SKILL, false)).toBe(SKILL)
  })

  it('creates front matter when a file has none', () => {
    expect(setManualOnly('# Body\n', true)).toBe('---\ndisable-model-invocation: true\n---\n\n# Body\n')
  })
})
