import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { describe, expect, it } from 'vitest'
import { firstLineWith, foldText, foldWithPlaces, queryWords, replyText, shownSpan, snippetParts } from './find-text'

const hits = (text: string, query: string) =>
  snippetParts(text, queryWords(query))
    .filter((part) => part.isHit)
    .map((part) => part.text)

const finds = (text: string, query: string) => queryWords(query).every((word) => foldText(text).includes(word))

describe('letters', () => {
  it('drops the accents of Latin letters only', () => {
    expect(finds('Le Café über Ångström', 'cafe uber angstrom')).toBe(true)
    expect(finds('Cafe\u0301', 'café')).toBe(true)
    expect(finds('ө й ё', 'и')).toBe(false)
    expect(finds('ё', 'е')).toBe(false)
    expect(finds('Сайн Байна', 'байна')).toBe(true)
    expect(finds('が', 'か')).toBe(false)
    expect(finds('ΣΟΦΟΣ', 'σοφος')).toBe(true)
    expect(finds('Straße', 'strasse')).toBe(true)
  })

  it('matches both ways of writing one letter', () => {
    for (const word of ['сайн', 'ёлка', 'がく', '한국어', 'résumé'])
      expect([finds(word.normalize('NFD'), word), finds(word, word.normalize('NFD'))]).toEqual([true, true])
  })

  it('marks the letters as they were written', () => {
    expect(hits('Le Café, CAFE\u0301, Straße', 'cafe strasse')).toEqual(['Café', 'CAFE\u0301', 'Straße'])
    expect(hits('Сайн'.normalize('NFD'), 'сайн')).toEqual(['Сайн'.normalize('NFD')])
    expect(hits('한국어'.normalize('NFD'), '국')).toEqual(['국'.normalize('NFD')])
  })

  it('folds piece by piece as it folds the whole', () => {
    for (const text of ['Ünïcode ΟΔΟΣ Й が 한국어 ß İ', 'e\u0301й👩🏽‍💻'.normalize('NFD')])
      expect(foldWithPlaces(text).folded).toBe(foldText(text))
  })
})

describe('snippets', () => {
  const textOf = (text: string, query: string) =>
    snippetParts(text, queryWords(query))
      .map((part) => part.text)
      .join('')

  it('cuts a long text before a hit far into it', () => {
    const text = textOf(`${'word '.repeat(60)}needle and more`, 'needle')
    expect(text.startsWith('…')).toBe(true)
    expect(text.indexOf('needle')).toBeLessThan(44)
  })

  it('never cuts through an emoji', () => {
    for (const emoji of ['😀', '👩🏽‍💻', '🇲🇳', '👨‍👩‍👧‍👦', 'e\u0301']) {
      const whole = new RegExp(`^…?(${emoji})*(needle)?(${emoji})*…?$`, 'u')
      for (let shift = 0; shift < 12; shift += 1) {
        const text = `${'x'.repeat(shift)}${emoji.repeat(150)}`
        expect(textOf(text, 'x').replace(/^x+/, '')).toMatch(whole)
        expect(textOf(`${emoji.repeat(60)}needle${emoji.repeat(150 + shift)}`, 'needle')).toMatch(whole)
      }
    }
  })

  it('marks a whole emoji', () => {
    expect(hits('by 👩🏽‍💻 now', '👩')).toEqual(['👩🏽‍💻'])
  })
})

const BLOCK = /^(p|li|ul|ol|td|th|tr|table|pre|h\d|blockquote|hr)$/

const screenText = (markdown: string) =>
  renderToStaticMarkup(<Markdown remarkPlugins={[remarkGfm, remarkBreaks]}>{markdown}</Markdown>)
    .replace(/<br\/?>\n?|<\/?([a-z][\w-]*)[^>]*>/gi, (_, name?: string) => (!name || BLOCK.test(name) ? '\n' : ''))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&')

// Every "lantern" has a number behind it, so the place on screen can be told from the others.
const REPLY = `# The lantern n01
A lantern n02 and a **lantern n03** and a *lantern* n04, then _lantern_ n05.
Same words: a lantern n06
Same words: a lantern n07

## \`lantern n08\` in a heading

| Name | What |
|:-----|-----:|
| lantern n09 | first |
| **lantern** n10 | \`a \\| lantern n11\` |
| plain | [lantern n12](https://example.com/lantern) |

Name | What
--- | ---
lantern n13 | bare

- [ ] lantern n14
- [x] ~~lantern~~ n15
- a [lantern](https://example.com/a_(lantern)) n16
  1. lantern n17
  2. nested **bold \`lantern\`** n18

> lantern n19
> - quoted *lantern n20*

\`\`\`ts
const lantern = 'n21' // **not bold** [x](y)
| lantern n22 | in code |
\`\`\`

Escaped \\*lantern n23\\* and a & b &amp; lantern n24, https://example.com/lantern n25
***
Last lantern n26, snake_lantern_case n27`

describe('the listed place and the marked one', () => {
  const numberAfter = (text: string, from: number) => /n\d\d/.exec(text.slice(from))?.[0]

  it('are the same for every kind of Markdown', () => {
    const text = replyText(REPLY)
    const screen = foldText(screenText(REPLY))
    const words = queryWords('lantern')
    const seen: Array<string | undefined> = []
    for (const [line, content] of text.split('\n').entries()) {
      const listed = foldText(content).indexOf('lantern')
      if (listed === -1) continue
      const span = shownSpan(screen, { text, line }, words)
      const wanted = numberAfter(content, listed)
      expect(span && numberAfter(screen, span.start), content).toBe(wanted)
      seen.push(wanted)
    }
    expect(seen).toHaveLength(20)
  })

  it('tells equal lines apart', () => {
    const markdown = 'Run it.\n\n- [ ] run it\n- [ ] run it\n\n| run it |\n|---|\n| run it |\n\nThen run it.'
    const text = replyText(markdown)
    const screen = foldText(screenText(markdown))
    const spans = text
      .split('\n')
      .flatMap((content, line) => (/run/i.test(content) ? [shownSpan(screen, { text, line }, ['run'])?.start] : []))
    expect(spans).toHaveLength(6)
    expect(spans).toEqual([...new Set(spans)].sort((a, b) => Number(a) - Number(b)))
  })

  it('shows no Markdown in the list', () => {
    expect(replyText('# A **bold** [link](https://x.y) and `__init__`\n- [x] _it_ snake_case a | b')).toBe(
      'A bold link and __init__\nit snake_case a | b'
    )
    expect(
      replyText('| a | b |\n|---|---|\n| c | d |')
        .split('\n')
        .map((line) => line.split(/\s+/))
    ).toEqual([['a', 'b'], [''], ['c', 'd']])
    expect(replyText('```\n__name__ * 2\n```')).toBe('\n__name__ * 2\n')
  })

  it('counts equal matches in an output of its own', () => {
    const text = 'ok 1\nfail\nok 1\nok 1'
    expect(shownSpan(text, { text, line: 2 }, ['ok'])).toEqual({ start: 10, end: 12 })
  })

  it('goes to the first line with any of the words', () => {
    expect(firstLineWith('one\nthe ledger\nan export of the ledger', 'export ledger')).toBe(1)
  })
})
