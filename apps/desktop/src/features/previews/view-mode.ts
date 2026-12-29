import { create } from 'zustand'
import { fileViewOf, hasBothViews, previewKind } from '@mood-code/viewers/kinds'
import type { FileView } from '@mood-code/viewers/kinds'
import { useSettings } from '@/features/settings/store'

type FileViews = { views: Readonly<Record<string, FileView>> }

// Only for this session. What the user picks for a kind of file is kept in the settings.
const useFileViews = create<FileViews>()(() => ({ views: {} }))

export const useFileView = (path: string) => {
  const picked = useFileViews((state) => state.views[path])
  const byKind = useSettings((state) => state.fileViews)
  return fileViewOf(path, picked, byKind)
}

const setView = (path: string, view: FileView) =>
  useFileViews.setState(({ views }) => (views[path] === view ? { views } : { views: { ...views, [path]: view } }))

export const chooseView = (path: string, view: FileView) => {
  const kind = previewKind(path)
  if (kind === null || !hasBothViews(path)) return
  setView(path, view)
  const { fileViews, update } = useSettings.getState()
  update({ fileViews: { ...fileViews, [kind]: view } })
}

// For a place in the text or a new file. It says nothing about how the user likes to see this kind of file.
export const showCode = (path: string) => {
  if (hasBothViews(path)) setView(path, 'code')
}

export const toggleView = (path: string) => {
  const current = fileViewOf(path, useFileViews.getState().views[path], useSettings.getState().fileViews)
  chooseView(path, current === 'code' ? 'rendered' : 'code')
}
