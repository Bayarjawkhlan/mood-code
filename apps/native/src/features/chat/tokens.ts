import type { ComposerCommandView } from '@mood-code/protocol'

export type ComposerToken = { kind: 'command' | 'mention'; query: string; start: number; end: number }

const COMMAND = /^\s*\/(\S*)$/
// An @ inside a word, as in an email address, is not a mention.
const MENTION = /(?:^|[\s([{"'`])@([^\s@]*)$/

// `query` is what stands before the cursor; `end` takes in the rest of the word, so picking an entry replaces all of it.
export function tokenAt(text: string, cursor: number): ComposerToken | null {
  const before = text.slice(0, cursor)
  const command = COMMAND.exec(before)
  const query = (command ?? MENTION.exec(before))?.[1]
  if (query === undefined) return null
  const rest = /^\S*/.exec(text.slice(cursor))?.[0].length ?? 0
  return { kind: command ? 'command' : 'mention', query, start: cursor - query.length - 1, end: cursor + rest }
}

export function replaceToken(text: string, token: ComposerToken, insert: string) {
  const after = text.slice(token.end)
  const spaced = /^\s/.test(after) || /\s$/.test(insert) ? insert : `${insert} `
  const cursor = token.start + spaced.length + (spaced === insert && /^\s/.test(after) ? 1 : 0)
  return { text: text.slice(0, token.start) + spaced + after, cursor }
}

function commandRank(command: ComposerCommandView, query: string) {
  const name = command.name.toLowerCase()
  if (name.startsWith(query)) return 0
  if (name.split(/[:_-]/).some((part) => part.startsWith(query))) return 1
  if (name.includes(query)) return 2
  return command.description.toLowerCase().includes(query) ? 3 : null
}

export function matchCommands(commands: readonly ComposerCommandView[], query: string) {
  const needle = query.toLowerCase()
  return commands
    .flatMap((command) => {
      const rank = commandRank(command, needle)
      return rank === null ? [] : [{ command, rank }]
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ command }) => command)
}
