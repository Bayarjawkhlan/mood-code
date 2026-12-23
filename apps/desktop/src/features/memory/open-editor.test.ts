import { afterEach, describe, expect, it } from 'vitest'
import { registerEditor, rewriteOpenEditor } from './open-editor'

const rename = (_path: string, texts: Array<string>) =>
  Promise.resolve(texts.map((text) => text.replaceAll('[[old]]', '[[new]]')))

const editorWith = (path: string, texts: Array<string>) => {
  const editor = { texts, close: () => {} }
  editor.close = registerEditor({
    path,
    texts: () => editor.texts,
    replace: (next) => (editor.texts = next)
  })
  return editor
}

describe('rewriteOpenEditor', () => {
  let close = () => {}
  afterEach(() => close())

  it('changes the saved and the unsaved text of the open note', async () => {
    const editor = editorWith('me/a', ['[[old]]', '[[old]] typed'])
    close = editor.close
    expect(await rewriteOpenEditor(rename)).toEqual({
      path: 'me/a',
      before: '[[old]]\n[[old]] typed',
      after: '[[new]]\n[[new]] typed'
    })
    expect(editor.texts).toEqual(['[[new]]', '[[new]] typed'])
    expect(await rewriteOpenEditor(rename)).toBeNull()
  })

  it('keeps what is typed while the links are looked up', async () => {
    const editor = editorWith('me/a', ['[[old]]'])
    close = editor.close
    let calls = 0
    await rewriteOpenEditor((path, texts) => {
      if (calls++ === 0) editor.texts = ['[[old]] and more']
      return rename(path, texts)
    })
    expect(calls).toBe(2)
    expect(editor.texts).toEqual(['[[new]] and more'])
  })

  it('leaves a note alone that closed or gave way to another meanwhile', async () => {
    const first = editorWith('me/a', ['[[old]]'])
    const second = { current: first }
    await rewriteOpenEditor((path, texts) => {
      if (path === 'me/a') {
        first.close()
        second.current = editorWith('me/b', ['[[old]] b'])
      }
      return rename(path, texts)
    })
    close = second.current.close
    expect(first.texts).toEqual(['[[old]]'])
    expect(second.current.texts).toEqual(['[[new]] b'])
    close()
    expect(await rewriteOpenEditor(rename)).toBeNull()
  })
})
