import { t } from '@lingui/core/macro'
import { convertFileSrc } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import type { ModelFormat } from '@mood-code/viewers'
import { extensionOf } from '@mood-code/viewers/kinds'
import type { PreviewKind } from '@mood-code/viewers/kinds'
import { baseName } from '@/features/files/paths'
import type { PathScope } from '@/features/response-links/types'
import { openResolvedPath } from '@/features/response-links/utils'
import { frameTheme } from '@/features/user-plugins/host'
import { ipc } from '@/lib/ipc'
import { PREVIEW_SCHEME, THREAD_PAGE_QUERY } from './constants'
import { previewUrl } from './detect'
import { servedPath } from './remote'

export const previewSrc = (path: string, version: number) =>
  previewUrl(convertFileSrc('', PREVIEW_SCHEME), servedPath(path), version)

export const pageSrc = (path: string, version: number, { draft, token }: { draft: number; token?: string }) =>
  previewSrc(path, version) + (draft === 0 ? '' : `&draft=${draft}`) + (token === undefined ? '' : `&net=${token}`)

const MODEL_FORMATS = ['glb', 'gltf', 'stl', 'obj'] as const satisfies ReadonlyArray<ModelFormat>

export const modelFormatOf = (path: string): ModelFormat | null =>
  MODEL_FORMATS.find((format) => format === extensionOf(path)) ?? null

export type PageTheme = { scheme: 'dark' | 'light'; text: string; back: string }

export const pageTheme = (): PageTheme => {
  const { kind, css } = frameTheme()
  return { scheme: kind, text: css['--foreground'] ?? '', back: css['--background'] ?? '' }
}

export const threadPageSrc = (path: string, version: number, theme: PageTheme) =>
  `${previewSrc(path, version)}&${THREAD_PAGE_QUERY}&${new URLSearchParams(theme).toString()}`

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const kindLabel = (kind: PreviewKind) => {
  switch (kind) {
    case 'html':
      return t`Live page`
    case 'svg':
      return t`SVG image`
    case 'image':
      return t`Image`
    case 'pdf':
      return t`PDF`
    case 'markdown':
      return t`Document`
    case 'video':
      return t`Video`
    case 'audio':
      return t`Audio`
    case 'model':
      return t`3D model`
    case 'table':
      return t`Table`
    case 'notebook':
      return t`Notebook`
    case 'database':
      return t`Database`
    case 'diagram':
      return t`Diagram`
    case 'font':
      return t`Font`
  }
}

export const openInTab = (path: string, scope: PathScope | null) =>
  openResolvedPath({ path, isDir: false }, { raw: path, line: null, column: null }, scope)

export const openInDefaultApp = async (root: string, path: string) => {
  try {
    await ipc.previewOpen(root, path)
  } catch (error) {
    const name = baseName(path)
    const message = reason(error)
    toast.error(t`Could not open ${name}: ${message}`)
  }
}

export const exportPreviewFile = async (root: string, path: string) => {
  const name = baseName(path)
  let destination: string | null
  try {
    destination = await save({ defaultPath: name, title: t`Export ${name}` })
  } catch (error) {
    console.error('Could not show the save dialog', error)
    return
  }
  if (destination === null) return
  try {
    await ipc.previewExport(root, path, destination)
    toast.success(t`Exported ${name}`)
  } catch (error) {
    const message = reason(error)
    toast.error(t`Could not export ${name}: ${message}`)
  }
}
