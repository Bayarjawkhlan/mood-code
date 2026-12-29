import { toolCallInfo } from '@mood-code/protocol/tools'
import type { ChatItem, ToolItem } from '@/features/workspace/types'
import { FIRST_VIEW, MAX_PREVIEW_CARDS, PREVIEW_EXTENSIONS, TEXT_KINDS, TEXT_MODELS } from './constants'
import type { FileView, PreviewKind, PreviewRef } from './types'

const SCHEME = /^[a-z][a-z\d+.-]*:/i
const LINE_SUFFIX = /(?::\d+){1,2}$|#L\d+.*$/
const LINK_TARGET = /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const INLINE_CODE = /`([^`\n]+)`/g
const FENCED_CODE = /^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm

export const extensionOf = (path: string) => {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

export const previewKind = (path: string): PreviewKind | null => PREVIEW_EXTENSIONS[extensionOf(path)] ?? null

export const hasBothViews = (path: string) => {
  const kind = previewKind(path)
  return kind !== null && (TEXT_KINDS.includes(kind) || TEXT_MODELS.includes(extensionOf(path)))
}

export const fileViewOf = (
  path: string,
  picked: FileView | undefined,
  byKind: Partial<Record<PreviewKind, FileView>>
): FileView => {
  const kind = previewKind(path)
  if (kind === null) return 'code'
  if (!hasBothViews(path)) return 'rendered'
  return picked ?? byKind[kind] ?? FIRST_VIEW
}

// The other kinds are pictures of a file, and keep their card.
export const isThreadPage = (kind: PreviewKind) => kind === 'html'

const normalized = (path: string) => {
  const parts: Array<string> = []
  for (const part of path.split('/')) {
    if (part === '.' || (part === '' && parts.length > 0)) continue
    if (part === '..') {
      if (parts.length > 1) parts.pop()
    } else parts.push(part)
  }
  return parts.join('/')
}

// macOS reports /tmp and /var paths under /private, while a thread folder may be stored without it.
const underRoot = (root: string, path: string) => {
  const base = root.replace(/\/$/, '')
  const inside = (candidate: string) => path.startsWith(`${candidate}/`)
  if (inside(base)) return path
  if (inside(`/private${base}`)) return path.slice('/private'.length)
  return null
}

export const resolvePreviewPath = (raw: string, root: string, there = root) => {
  let value = raw.trim()
  if (value.startsWith('file://')) value = value.slice('file://'.length)
  else if (SCHEME.test(value) || value.startsWith('#') || value.startsWith('~')) return null
  try {
    value = decodeURIComponent(value.replace(/[?].*$/, ''))
  } catch {
    return null
  }
  value = value.replace(LINE_SUFFIX, '')
  if (value === '' || previewKind(value) === null) return null
  const base = there.replace(/\/$/, '')
  const found = underRoot(there, normalized(value.startsWith('/') ? value : `${base}/${value}`))
  return found === null || there === root ? found : root + found.slice(base.length)
}

const writtenPaths = (tool: ToolItem) => {
  if (tool.output === null || tool.isError) return []
  if (tool.edits && tool.edits.length > 0) return tool.edits.map((edit) => edit.path)
  const call = toolCallInfo(tool.name, tool.detail)
  if (call.action !== 'edit' && call.action !== 'write') return []
  // Codex lists every file of one change in its detail, joined with ", ".
  return call.target.split(', ')
}

export const mentionedPaths = (text: string) => {
  const prose = text.replace(FENCED_CODE, '')
  const links = Array.from(prose.matchAll(LINK_TARGET), (match) => match[1] ?? '')
  const codes = Array.from(prose.matchAll(INLINE_CODE), (match) => match[1] ?? '')
  return [...links, ...codes].filter((raw) => raw !== '')
}

type Found = { paths: Array<string>; isWrite: boolean }

const foundIn = (item: ChatItem): Found | null => {
  if (item.kind === 'tool') return { paths: writtenPaths(item), isWrite: true }
  if (item.kind === 'assistant') return { paths: mentionedPaths(item.text), isWrite: false }
  return null
}

// Cards per prompt id, in order of first appearance. What came before the first prompt gets none.
export const turnPreviews = (items: ReadonlyArray<ChatItem>, root: string | null, there?: string) => {
  const byPrompt = new Map<string, Array<PreviewRef>>()
  if (root === null) return byPrompt
  let refs: Array<PreviewRef> | null = null
  for (const item of items) {
    if (item.kind === 'user') {
      refs = []
      byPrompt.set(item.id, refs)
      continue
    }
    const found = refs === null ? null : foundIn(item)
    if (refs === null || found === null) continue
    for (const raw of found.paths) {
      const path = resolvePreviewPath(raw, root, there)
      const kind = path === null ? null : previewKind(path)
      if (path === null || kind === null) continue
      const known = refs.find((ref) => ref.path === path)
      if (known) {
        if (found.isWrite) known.version += 1
      } else if (refs.length < MAX_PREVIEW_CARDS) {
        refs.push({ path, kind, version: found.isWrite ? 1 : 0 })
      }
    }
  }
  for (const [id, found] of byPrompt) if (found.length === 0) byPrompt.delete(id)
  return byPrompt
}

const HEADING = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m

export const markdownTitle = (text: string) => {
  const heading = HEADING.exec(text.replace(FENCED_CODE, ''))?.[1]
  const title = heading?.replace(/[*_`]/g, '').trim()
  return title === undefined || title === '' ? null : title
}

// Slashes stay unencoded so a page's relative `style.css` resolves beside it.
export const previewUrl = (base: string, path: string, version: number) => {
  const slashed = path.replace(/\\/g, '/')
  const absolute = slashed.startsWith('/') ? slashed : `/${slashed}`
  const encoded = absolute.split('/').map(encodeURIComponent).join('/')
  return `${base.replace(/\/$/, '')}${encoded}?v=${version}`
}
