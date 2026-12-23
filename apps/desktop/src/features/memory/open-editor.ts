type OpenEditor = {
  // Where the note is, or `folder/` for one not saved yet.
  path: string
  texts: () => Array<string>
  replace: (texts: Array<string>) => void
}

export type Rewritten = { path: string; before: string; after: string }

let openEditor: OpenEditor | null = null

export const registerEditor = (editor: OpenEditor) => {
  openEditor = editor
  return () => {
    if (openEditor === editor) openEditor = null
  }
}

// Typing goes on while Rust reads the text, so a text that changed meanwhile is read again.
export const rewriteOpenEditor = async (
  rewrite: (path: string, texts: Array<string>) => Promise<Array<string>>
): Promise<Rewritten | null> => {
  while (openEditor) {
    const editor = openEditor
    const texts = editor.texts()
    const next = await rewrite(editor.path, texts)
    const now = editor.texts()
    if (openEditor !== editor || texts.some((text, index) => text !== now[index])) continue
    if (texts.every((text, index) => text === next[index])) return null
    editor.replace(next)
    return { path: editor.path, before: texts.join('\n'), after: next.join('\n') }
  }
  return null
}
