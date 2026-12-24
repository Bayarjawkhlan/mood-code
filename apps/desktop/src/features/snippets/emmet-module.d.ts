// The package has types but its `exports` do not name them.
declare module 'emmet' {
  type Config = {
    type: 'markup' | 'stylesheet'
    syntax: string
    maxRepeat?: number
    options?: {
      'output.field'?: (index: number, placeholder: string) => string
      'output.indent'?: string
      'output.selfClosingStyle'?: 'html' | 'xhtml' | 'xml'
    }
  }

  export default function expandAbbreviation(abbreviation: string, config: Config): string

  export function resolveConfig(config: Config): { snippets: Record<string, string> }

  export function extract(
    line: string,
    pos: number,
    options: { type: Config['type']; lookAhead?: boolean }
  ): { abbreviation: string; start: number; end: number } | undefined
}
