import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { countHidden, hiddenRuns, withHiddenNamed, withoutHidden } from '../hidden.ts'

const marks = (text: string) => hiddenRuns(text).flatMap((run) => (run.isHidden ? [run.text] : []))

describe('hidden characters', () => {
  test('marks text that a reader would not see', () => {
    assert.deepEqual(marks('Be\u200bcareful'), ['U+200B'])
    assert.deepEqual(marks('access \u202eetelfed'), ['U+202E'])
    assert.deepEqual(marks('hi\u{e0041}\u{e0042}'), ['U+E0041', 'U+E0042'])
    assert.deepEqual(marks('a\u0000b\u001b[8m'), ['U+0000', 'U+001B'])
    assert.deepEqual(marks('x\ufe0f'), ['U+FE0F'])
    assert.deepEqual(marks('a\u200db'), ['U+200D'])
    assert.deepEqual(marks('over\rwrite'), ['U+000D'])
    assert.deepEqual(
      hiddenRuns('Be\u200bcareful').map((run) => run.text),
      ['Be', 'U+200B', 'careful']
    )
  })

  test('leaves normal text, line breaks and emoji alone', () => {
    const plain = '# Größe\r\n\tเก 日本 ❤️ 👩‍💻 🏳️‍🌈 1️⃣\n'
    assert.equal(countHidden([plain, '']), 0)
    assert.deepEqual(
      hiddenRuns(plain).map((run) => run.text),
      [plain]
    )
    assert.deepEqual(hiddenRuns(''), [])
  })

  test('names them in plain text, or drops them', () => {
    assert.equal(withHiddenNamed('rm \u202efdp.exe'), 'rm [U+202E]fdp.exe')
    assert.equal(withHiddenNamed('pnpm test\n'), 'pnpm test\n')
    assert.equal(withoutHidden('Be\u200bcareful'), 'Becareful')
  })
})
