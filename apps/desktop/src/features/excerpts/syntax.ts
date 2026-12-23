import { IndentContext, ensureSyntaxTree, getIndentation, language } from '@codemirror/language'
import type { LanguageSupport } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import type { ChangeSet, Text } from '@codemirror/state'
import { indentExtension, loadLanguage } from '@/features/editor/extensions'
import { useStatus } from '@/features/editor/status'
import { useEditor } from '@/features/editor/store'

const DATA_NAMES = ['commentTokens', 'closeBrackets', 'wordChars', 'indentOnInput'] as const

const BRACKETS = /\(\)|\[\]|\{\}/

// A state of its own for each file holds its grammar, since one state reads only one language.
export const createSyntax = (docOf: (path: string) => Text | undefined, onLoaded: () => void) => {
  const files = new Map<string, EditorState | null>()

  const show = (path: string, support: LanguageSupport | null) => {
    const doc = docOf(path)
    if (!doc || !files.has(path)) return
    const indent = useStatus.getState().indents[path]
    files.set(path, EditorState.create({ doc, extensions: [support ?? [], indent ? indentExtension(indent) : []] }))
    onLoaded()
  }

  const load = async (path: string) => {
    files.set(path, null)
    try {
      show(path, await loadLanguage(path, useEditor.getState().languages[path]))
    } catch (error) {
      console.error('Could not load the language', error)
    }
  }

  return {
    // Undefined while there is more to read than fits into `budget`, null without a grammar.
    treeOf: (path: string, upTo: number, budget: number) => {
      if (!files.has(path)) void load(path)
      const state = files.get(path)
      if (!state?.facet(language)) return null
      return ensureSyntaxTree(state, Math.min(upTo, state.doc.length), budget) ?? undefined
    },
    changed: (path: string, changes: ChangeSet) => {
      const state = files.get(path)
      if (!state) return
      if (state.doc.length === changes.length) files.set(path, state.update({ changes }).state)
      else files.delete(path)
    },
    forget: (path: string) => void files.delete(path),
    dataAt: (path: string, pos: number, side: -1 | 0 | 1) => {
      const state = files.get(path)
      if (!state) return []
      return DATA_NAMES.flatMap((name) => state.languageDataAt(name, pos, side).map((value) => ({ [name]: value })))
    },
    indentationAt: (path: string, pos: number, simulateBreak: number | null) => {
      const state = files.get(path)
      if (!state || pos > state.doc.length) return null
      const isBetween = BRACKETS.test(state.sliceDoc(Math.max(pos - 1, 0), pos + 1))
      const options = simulateBreak === null ? {} : { simulateBreak, simulateDoubleBreak: isBetween }
      return getIndentation(new IndentContext(state, options), pos)
    }
  }
}

export type Syntax = ReturnType<typeof createSyntax>
