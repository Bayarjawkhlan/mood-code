import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { docOfId } from '@/features/editor/buffers'
import { useLayout } from '@/features/shell/store'
import { ipc } from '@/lib/ipc'
import type { GitHistoryEntry } from '@/lib/ipc'
import { reasonText } from './actions'
import { loadBase } from './base'
import { changesOf } from './changes'
import { committedRange } from './lines'
import type { LineRange } from './lines'
import { useGitEditor } from './store'
import type { HistoryList, KnownBase } from './types'
import { openCommit } from './versions'

const LANE = `history ${crypto.randomUUID()}`

let asked = 0

// What the list was made for; the lines are those of the last commit.
let source: { base: KnownBase & { commit: string }; range: [number, number] | null } | null = null

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const load = async (list: HistoryList) => {
  if (!source) return
  const { base, range } = source
  const id = ++asked
  useGitEditor.setState({ history: { ...list, isLoading: true, error: null } })
  const settle = (next: Partial<HistoryList>) => {
    if (id === asked) useGitEditor.setState({ history: { ...list, isLoading: false, ...next } })
  }
  try {
    const found = await ipc.gitHistory(LANE, base.root, base.commit, base.headName, range, list.entries.length)
    if (found) settle({ entries: [...list.entries, ...found.entries], hasMore: found.hasMore })
  } catch (error) {
    settle({ error: errorText(error) })
  }
}

export const closeHistory = () => {
  asked++
  source = null
  useGitEditor.getState().setHistory(null)
  ipc.gitReadCancel(LANE).catch((error: unknown) => console.error('Could not stop reading the history', error))
}

export const loadMoreHistory = () => {
  const { history } = useGitEditor.getState()
  if (history && !history.isLoading) void load(history)
}

// `lines` are on screen, from 0; they are looked up in the last commit, where the history starts.
export const openHistory = async (path: string, lines: LineRange | null, docId = path) => {
  const doc = docOfId(docId)
  const base = await loadBase(path)
  if (base.type === 'none') {
    toast.info(reasonText(base.reason))
    return
  }
  const { commit } = base
  if (commit === null || base.head === null) {
    toast.info(t`This file is not committed yet, so it has no history.`)
    return
  }
  const range = lines && doc ? committedRange(changesOf(base, doc).hunks, lines) : null
  if (lines && !range) {
    toast.info(t`These lines are not committed yet, so they have no history.`)
    return
  }
  // The empty line after the last line break is on screen, but not in the commit.
  const count = base.head.lines.at(-1) === '' ? base.head.lines.length - 1 : base.head.lines.length
  if (range && range.from >= count) {
    toast.info(t`These lines are not committed yet, so they have no history.`)
    return
  }
  source = { base: { ...base, commit }, range: range && [range.from + 1, Math.min(range.to, count)] }
  useLayout.getState().showRightSidebar('git')
  useGitEditor.setState(({ historyFocus }) => ({ historyFocus: historyFocus + 1 }))
  await load({
    path,
    lines: lines && { from: lines.from + 1, to: lines.to },
    root: base.root,
    entries: [],
    hasMore: false,
    isLoading: true,
    error: null
  })
}

export const openEntry = ({ path, root }: HistoryList, entry: GitHistoryEntry, isPreview: boolean) =>
  openCommit(path, root, entry, isPreview)
