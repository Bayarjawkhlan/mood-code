import { AUTOMATE_COMMAND } from './constants'

const PATTERN = new RegExp(`^/${AUTOMATE_COMMAND}(?:\\s+([\\s\\S]*))?$`)

// The sentence after `/automate`: empty when nothing follows, null for any other prompt.
export const automateSentence = (prompt: string) => {
  const found = PATTERN.exec(prompt.trim())
  return found ? (found[1]?.trim() ?? '') : null
}

// What the agent reads instead of `/automate …`, which the chat keeps showing. English, like every prompt to an agent.
export const automatePrompt = (prompt: string) => {
  const sentence = automateSentence(prompt)
  if (!sentence) return null
  return [
    'The user typed /automate in Mood Code. Create one automation from the request below with the automation_create tool of the mood-code server; do not do the work itself now.',
    'Look at the project first when that helps you write good instructions. The agent that runs them does not see this conversation, so make them complete on their own. Pick the triggers, folder and workspace that fit, and the lowest access that still works. When something you need is missing or unclear, such as the time, ask one short question first. The user gets a card that shows everything and has to agree to it.',
    `<request>\n${sentence}\n</request>`
  ].join('\n\n')
}
