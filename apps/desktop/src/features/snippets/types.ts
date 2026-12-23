export type UserSnippet = {
  id: string
  name: string
  // What the user types to get it in the list of completions.
  prefixes: Array<string>
  // The text in VS Code's snippet syntax.
  body: string
  description: string
  // VS Code's language ids; none means every language.
  languages: Array<string>
}

export type CaseChange = 'upcase' | 'downcase' | 'capitalize' | 'camelcase' | 'pascalcase' | 'snakecase' | 'kebabcase'

export type FormatPart =
  | { kind: 'text'; text: string }
  | { kind: 'group'; group: number; change: CaseChange | null; whenSet: string | null; whenEmpty: string }

export type Transform = { pattern: string; flags: string; format: Array<FormatPart> }

export type SnippetPart =
  | { kind: 'text'; text: string }
  | {
      kind: 'stop'
      number: number
      // Null for a bare `$1`, which repeats the text of the stop with the same number.
      parts: Array<SnippetPart> | null
      choices: Array<string> | null
      transform: Transform | null
    }
  | { kind: 'variable'; name: string; parts: Array<SnippetPart> | null; transform: Transform | null }

// `order` counts the stops as they are written; `within` names those a stop lies inside.
export type ResolvedStop = {
  number: number
  from: number
  to: number
  order: number
  within: Array<number>
  choices: Array<string> | null
  transform: Transform | null
}

export type ResolvedSnippet = { text: string; stops: Array<ResolvedStop> }
