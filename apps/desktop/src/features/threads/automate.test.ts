import { describe, expect, it } from 'vitest'
import { automatePrompt, automateSentence } from './automate'

describe('/automate', () => {
  it('takes the sentence after the command and nothing else', () => {
    expect(automateSentence('/automate  every morning\ncheck CI ')).toBe('every morning\ncheck CI')
    expect(automateSentence('/automate')).toBe('')
    expect(automateSentence('/automated tests')).toBeNull()
    expect(automateSentence('please /automate this')).toBeNull()
  })

  it('tells the agent to use the tool, and leaves other prompts alone', () => {
    expect(automatePrompt('/automate check CI')).toContain('<request>\ncheck CI\n</request>')
    expect(automatePrompt('/automate')).toBeNull()
    expect(automatePrompt('/compact')).toBeNull()
  })
})
