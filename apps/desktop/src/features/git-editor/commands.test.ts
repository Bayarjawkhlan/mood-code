import '@/lib/page-stub'
import { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { expect, it, vi } from 'vitest'
import { useEditor } from '@/features/editor/store'
import { ipc } from '@/lib/ipc'
import { gitView } from './change-marks'

vi.spyOn(ipc, 'homeDir').mockResolvedValue('/Users/me')
// The editor asks for the home folder as it loads.
const { pathOf } = await import('./commands')

it('acts on the file a Peek shows, not on the tab around it', () => {
  useEditor.setState({ activePath: '/p/outer.ts' })
  const extensions = gitView.of({ path: '/p/inner.ts', docId: '/p/inner.ts', side: 'shown' })
  const peek = { state: EditorState.create({ extensions }) } as EditorView
  expect(pathOf(peek)).toBe('/p/inner.ts')
  expect(pathOf(null)).toBe('/p/outer.ts')
})
