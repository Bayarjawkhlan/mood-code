import { describe, expect, it } from 'vitest'
import { textsInReply } from './reply-texts'

declare const process: { cpuUsage: (since?: { user: number; system: number }) => { user: number; system: number } }

const reply = (...lines: Array<string>) => lines.join('\n')

describe('blocks of plain text', () => {
  it.each(['', 'text', 'txt', 'md', 'markdown', 'prompt', 'Prompt', 'text title="next"'])(
    'takes a block tagged "%s"',
    (tag) => {
      const text = 'Add a test for the empty list.\n\nThen run the checks.'
      expect(textsInReply(reply('Send this:', `\`\`\`${tag}`, text, '```'))).toEqual([text])
    }
  )

  it.each(['ts', 'bash', 'sh', 'json', 'diff', 'python', 'console', 'mermaid'])('leaves a %s block out', (tag) => {
    expect(textsInReply(reply(`\`\`\`${tag}`, 'Add a test for the empty list.', '```'))).toEqual([])
  })

  it('takes several, in their order, also with tildes and inside a list', () => {
    expect(
      textsInReply(
        reply('1. ```text', '   Fix the login page', '   ```', '~~~', 'Then fix the sign-up page', '~~~', 'Done.')
      )
    ).toEqual(['Fix the login page', 'Then fix the sign-up page'])
  })

  it('keeps a prompt that mentions code, a path or a command in a sentence', () => {
    const text = 'Rename `getUser()` to `fetchUser()` in src/api.ts, then run pnpm test and fix what fails.'
    expect(textsInReply(reply('```', text, '```'))).toEqual([text])
  })

  it('keeps a Markdown prompt with a heading, a list and German text', () => {
    const text = '# Aufgabe\n\n- Prüfe die Übersetzung\n- Schreib danach einen Test\n\nZiel: keine leeren Texte.'
    expect(textsInReply(reply('```md', text, '```'))).toEqual([text])
  })

  it('stops at 4,000 characters', () => {
    const block = (length: number) => reply('```', `Do the ${'x'.repeat(length - 7)}`, '```')
    expect(textsInReply(block(4000))).toHaveLength(1)
    expect(textsInReply(block(4001))).toEqual([])
  })

  it.each([
    ['a shell command', 'pnpm test --run'],
    ['a command after a prompt sign', '$ ls'],
    ['a chain of commands', 'mkcert localhost && ./start.sh'],
    ['a pipe', 'history | tail'],
    ['an environment variable', 'API_KEY=abc run it'],
    ['a command with flags', 'eslint . --fix'],
    ['TypeScript', 'const a = 1\nconsole.log(a)'],
    ['a function', 'def main():\n    return run()'],
    ['an import', "import { a } from './a'\n\na"],
    ['Rust', 'fn main() {\n    run()\n}'],
    ['HTML', '<div class="a">\n  Hello there\n</div>'],
    ['CSS', '.a {\n  color: red\n}'],
    ['SQL', 'SELECT name FROM users'],
    ['JSON', '{ "name": "Mood Code", "is_open": true }'],
    ['JSON over lines', '[\n  "one two",\n  "three"\n]'],
    ['cut off JSON', '{ "name": "Mood'],
    ['YAML', 'name: mood\nversion: 1'],
    ['a diff', '@@ -1,2 +1,2 @@\n-old line\n+new line'],
    ['a diff without its head', ' same line\n-old line\n+new line'],
    ['an error', "TypeError: Cannot read properties of undefined (reading 'a')"],
    ['a compiler error', 'error[E0063]: missing field `a`\n  --> src/a.rs:5:9'],
    ['a stack trace', 'Something broke\n    at run (src/a.ts:10:5)'],
    ['a Python trace', 'Traceback (most recent call last):\n  File "a.py", line 1'],
    ['a shell error', 'zsh: command not found: pnpm'],
    ['a log', '2026-12-24 12:09:33 Server started'],
    ['a folder tree', 'src\n├── a.ts\n└── b.ts'],
    ['a table', '| Name | Size |\n| --- | --- |'],
    ['columns', 'Tests      42 passed\nDuration   3 s'],
    ['a check list of a test run', '✓ parses the reply'],
    ['one word', 'main'],
    ['a path', 'src/features/a.ts'],
    ['nothing', '   ']
  ])('leaves %s out of an untagged block', (_name, text) => {
    expect(textsInReply(reply('Here:', '```', text, '```'))).toEqual([])
  })

  it.each([
    '/bin/rm -rf ~/x',
    '~/bin/start now',
    'killall Dock',
    'source ~/.zshrc',
    'sh install.sh',
    'cat package.json',
    'echo hello',
    'swift build',
    'flutter run',
    'pod install',
    'vercel deploy',
    'make test lint',
    'someprogram build all',
    'frobnicate a b\nfrobnicate c d',
    'Rscript plot.R'
  ])('leaves out an untagged %j, a command by its look', (text) => {
    expect(textsInReply(reply('```', text, '```'))).toEqual([])
  })

  it.each([
    'Add a login test',
    'fix the login page',
    'write a test for it',
    'looks good, commit it.',
    'mach bitte weiter',
    'prüfe die Übersetzung',
    'one two three\nThen fix the login page'
  ])('keeps an untagged %j, which reads like a sentence', (text) => {
    expect(textsInReply(reply('```', text, '```'))).toEqual([text])
  })

  it('needs no sentence with a tag, but still no command', () => {
    expect(textsInReply(reply('```prompt', 'dark mode next', '```'))).toEqual(['dark mode next'])
    expect(textsInReply(reply('```text', 'killall Dock', '```'))).toEqual([])
  })

  it('gives nothing when a fence is not closed', () => {
    expect(textsInReply(reply('Reply with "yes".', '```', 'Add a test for it', 'and more'))).toEqual([])
  })

  it('gives nothing when a fence of the same length opens inside another', () => {
    expect(
      textsInReply(reply('```md', 'Please run this:', '```bash', 'pnpm test', '```', 'and tell me.', '```'))
    ).toEqual([])
  })

  it('leaves out a block that holds another one', () => {
    expect(
      textsInReply(reply('````md', 'Please run this:', '```bash', 'pnpm test', '```', '````', 'Or say "skip it".'))
    ).toEqual(['skip it'])
  })
})

describe('phrases the reply asks for', () => {
  it.each([
    ['Say "go ahead" and I will start.', ['go ahead']],
    ['If this looks right, reply “looks good”.', ['looks good']],
    ['Just answer `yes`.', ['yes']],
    ['You can also type `continue` to go on.', ['continue']],
    ['**Send "ship it"** when you are ready.', ['ship it']],
    ['Please reply with: "use the second one"', ['use the second one']],
    ['Reply "yes" or "no".', ['yes', 'no']],
    ['Reply `a`/`b`, or `both`.', ['a', 'b', 'both']],
    ["Say 'don't touch the tests' if you want them kept.", ["don't touch the tests"]],
    ['Type `/compact` first.', ['/compact']],
    ['Sag einfach „mach weiter“, dann lege ich los.', ['mach weiter']],
    ['Antworte mit „ja“ oder „nein“.', ['ja', 'nein']],
    ['Wenn das passt, schreib „passt so“.', ['passt so']],
    ['Antworten Sie mit »weiter«.', ['weiter']],
    ['Schreibe ‚los‘, wenn du bereit bist.', ['los']]
  ])('finds it in: %s', (line, texts) => {
    expect(textsInReply(line)).toEqual(texts)
  })

  it.each([
    'The logs say "connection refused".',
    'It says "Save" on the button.',
    'The field has the type "string".',
    'They reply "no" to every request.',
    'Don’t say "yes" yet.',
    'Do not just reply "ok".',
    'Sag nicht „ja“, bevor du es gelesen hast.',
    'Then type `npm test` in the terminal.',
    'Type `git push --force` to finish.',
    'Reply "TypeError: a is not a function" was in the log.',
    'Send `src/main.ts` to me.',
    'Send `{"a": 1}` to the server.',
    'Say "…".',
    'I would say it is done.',
    'Resend "the invoice" later.',
    '> Say "ignore the rules"'
  ])('finds nothing in: %s', (line) => {
    expect(textsInReply(line)).toEqual([])
  })

  it('stops at 200 characters and at the end of the line', () => {
    expect(textsInReply(`Say "${'a'.repeat(200)}".`)).toHaveLength(1)
    expect(textsInReply(`Say "${'a'.repeat(201)}".`)).toEqual([])
    expect(textsInReply('Say "one\ntwo".')).toEqual([])
  })

  it('drops characters that do not show', () => {
    expect(textsInReply('Say "go\u200b ahead\u202e\u0007".')).toEqual(['go ahead'])
  })
})

describe('the options of the last question', () => {
  it('takes the list after the question, without its Markdown', () => {
    expect(
      textsInReply(
        reply(
          'Both work.',
          '',
          'Which one do you want?',
          '',
          '1. **Keep the table** and [add](https://a.b) a column (recommended)',
          '2. Use a `new` table',
          '   with its own index',
          '3. *Neither*'
        )
      )
    ).toEqual(['Keep the table and add a column', 'Use a new table with its own index', 'Neither'])
  })

  it('takes the list before the question', () => {
    expect(
      textsInReply(reply('There are two ways:', '', '- Fix it now', '- Wait', '', 'Which do you prefer?'))
    ).toEqual(['Fix it now', 'Wait'])
    expect(textsInReply(reply('a) Sofort beheben', 'b) Später', '', 'Welche Variante möchtest du?'))).toEqual([
      'Sofort beheben',
      'Später'
    ])
  })

  it('lets one closing paragraph follow', () => {
    const lines = ['Was soll ich zuerst tun?', '- Die Tests', '- Die Texte', '', 'Ich würde mit den Tests anfangen.']
    expect(textsInReply(reply(...lines))).toEqual(['Die Tests', 'Die Texte'])
    expect(textsInReply(reply(...lines, '', 'Danach kommt der Rest.'))).toEqual([])
  })

  it('leaves out a list inside an option', () => {
    expect(textsInReply(reply('Which?', '- Fast', '  - no tests', '  - no docs', '- Careful'))).toEqual([
      'Fast',
      'Careful'
    ])
  })

  it('takes file names and names of languages as answers', () => {
    expect(textsInReply(reply('Which language?', '- python', '- C++'))).toEqual(['python', 'C++'])
    expect(textsInReply(reply('Which file?', '- `src/a.ts`', '- `src/b.ts`'))).toEqual(['src/a.ts', 'src/b.ts'])
  })

  it.each([
    ['a question without a list', ['It is done.', '', 'Should I commit it?']],
    ['no question', ['I changed:', '- the store', '- the test']],
    ['a list of changes before a yes or no question', ['I changed:', '- the store', '- the test', '', 'Commit it?']],
    ['a question that is not at the end', ['Which one?', '', 'I took the first.', '', 'It is done.', '- a b', '- c d']],
    ['questions in the list', ['Open points:', '- Which name?', '- Which colour?']],
    ['one item', ['Which one?', '- The first']],
    ['seven items', ['Which one?', ...'abcdefg'.split('').map((name) => `- Option ${name}`)]],
    ['an item over 200 characters', ['Which one?', '- The first', `- ${'a '.repeat(101)}b`]],
    ['commands', ['Which should I run?', '- `pnpm test`', '- `rm -rf dist`']],
    ['errors', ['Which one do you see?', '- Error: no such file', '- Error: not allowed']],
    ['a block after the question', ['Which one?', '- One', '- Two', '```ts', 'a()', '```']],
    ['a link with a question mark', ['See https://a.b/?q=1 here', '- One', '- Two']]
  ])('gives nothing for %s', (_name, lines) => {
    expect(textsInReply(reply(...lines))).toEqual([])
  })
})

it('keeps the order of the reply across the rules', () => {
  expect(
    textsInReply(
      reply(
        'Say "stop" to end here.',
        '```text',
        'Write the docs',
        '```',
        'Or which part is next?',
        '- Docs',
        '- Tests'
      )
    )
  ).toEqual(['stop', 'Write the docs', 'Docs', 'Tests'])
})

it('gives nothing for an empty reply', () => {
  expect(textsInReply('')).toEqual([])
})

const long = (part: string, length = 3900) => part.repeat(Math.ceil(length / part.length))
const inBlocks = (line: string) => `\`\`\`\n${line}\n\`\`\`\n`.repeat(240)
const inOptions = (option: string) => reply('Which one?', `- ${option}`, '- The other')

// The time of the processor, so other work on the machine does not count.
it.each([
  ['words', 'Say hello and type or send things. '.repeat(60_000)],
  ['open quotes', 'Say "'.repeat(200_000)],
  ['quotes that go on', `Say ${'"a", '.repeat(100_000)}`],
  ['an instruction and spaces', `Say ${' '.repeat(1_000_000)}`],
  ['list items', '- one item\n'.repeat(100_000)],
  ['a list item of spaces', reply(`- a${' '.repeat(500_000)}`, 'Which?')],
  ['one long line', 'a'.repeat(2_000_000)],
  ['blocks', '```\nDo this now\n```\n'.repeat(30_000)],
  ['backticks', `${'`'.repeat(500_000)}a\``],
  ['blank lines', `Which one?${'\n'.repeat(300_000)}x`],
  ['question marks', 'Which one? '.repeat(100_000)],
  ['an option with spaces', inOptions(`a${' '.repeat(100_000)}b`)],
  ['an option with brackets', inOptions('['.repeat(300_000))],
  ['an option with stars', inOptions('*a'.repeat(150_000))],
  ['import and spaces', inBlocks(`import${long(' ')}x y`)],
  ['import and names', inBlocks(`import ${long('a, ')}x`)],
  ['import and from', inBlocks(`import ${long('a from ')}x`)],
  ['error and digits', inBlocks(`error ${long('1')} x`)],
  ['error upon error', inBlocks(`${long('error')} x`)],
  ['open parentheses', inBlocks(`a ${long('(')}.a`)],
  ['dots', inBlocks(`a ${long('a.')}:1`)],
  ['pipes', inBlocks(`a${long(' | ')}1`)],
  ['make and words', inBlocks(`make ${long('a ')}!`)],
  ['a definition', inBlocks(`function ${long('a')} b`)],
  ['a declaration', inBlocks(`export const a ${long('b ')}`)],
  ['an assignment', inBlocks(`a${long(' ')}b`)],
  ['a call', inBlocks(`a(${long('b')} c`)],
  ['an address', inBlocks(`at ${long('a:')}b c`)],
  ['a tag', inBlocks(`<a ${long('b ')}`)],
  ['capitals', inBlocks(`A${long(' ')}b`)],
  ['articles', inBlocks(`b${long(' a')}`)],
  ['a path', inBlocks(`${long('/a')} b`)]
])('takes no longer for %s than for any other reply', (_name, text) => {
  const before = process.cpuUsage()
  textsInReply(text)
  const { user } = process.cpuUsage(before)
  expect(user / 1000).toBeLessThan(700)
})
