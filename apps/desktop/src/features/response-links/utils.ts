import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'

import { useEditor } from '@/features/editor/store'
import { revealInFile } from '@/features/editor/utils'
import { isInside, revealInFinder, revealInTree } from '@/features/files/utils'
import { sessionRootIn } from '@/features/sessions/utils'
import { useLayout } from '@/features/shell/store'
import { newTerminal } from '@/features/terminal/utils'
import { locationKeyOf, useWorkspace } from '@/features/workspace/store'
import type { LocationKey } from '@/features/workspace/types'
import { ipc, type ResolvedPath } from '@/lib/ipc'

import { CHECK_DELAY_MS, MAX_CHECK_BATCH, MAX_PATH_LENGTH, RECHECK_DELAY_MS, SHELL_LANGUAGES } from './constants'
import type { PathCheck, PathRef, PathScope, ShellLanguage } from './types'

const NOT_A_PATH = /[\s*?<>|"'`{};,!^\\]/
// Control and bidi characters don't show in the block but the shell acts on them, so such a block gets no Run.
const HIDDEN_CONTROL = /[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/
const WEB_OR_SCHEME = /^(?:[a-z][a-z\d+.-]*:\/\/|(?:mailto|tel|data|javascript|about):)/i
const LINE_SUFFIX = /:(\d+)(?::(\d+))?$/
const LINE_ANCHOR = /#L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?$/

const isPathShaped = (raw: string) =>
  raw.length > 0 &&
  raw.length <= MAX_PATH_LENGTH &&
  !NOT_A_PATH.test(raw) &&
  !raw.startsWith('-') &&
  !raw.includes('://') &&
  /[./]/.test(raw) &&
  !/^[\d./]+$/.test(raw.replace(/^~/, ''))

const positive = (text: string | undefined) => {
  const value = text === undefined ? NaN : Number(text)
  return Number.isInteger(value) && value > 0 ? value : null
}

const pathRef = (raw: string, line: string | undefined, column: string | undefined): PathRef | null =>
  isPathShaped(raw) ? { raw, line: positive(line), column: positive(line) === null ? null : positive(column) } : null

// Inline code and link targets only; prose is never parsed, since too many words there look like file names.
export const parsePathRef = (text: string, isHref = false): PathRef | null => {
  let value = text.trim()
  if (isHref) {
    if (value.startsWith('#') || (WEB_OR_SCHEME.test(value) && !value.startsWith('file://'))) return null
    value = value.replace(/^file:\/\//, '').replace(/[?].*$/, '')
    try {
      value = decodeURIComponent(value)
    } catch {
      return null
    }
    const anchor = LINE_ANCHOR.exec(value)
    if (anchor) return pathRef(value.slice(0, anchor.index), anchor[1], anchor[2])
  }
  const suffix = LINE_SUFFIX.exec(value)
  return suffix ? pathRef(value.slice(0, suffix.index), suffix[1], suffix[2]) : pathRef(value, undefined, undefined)
}

const checks = new Map<string, PathCheck>()
const queued = new Map<string, PathCheck>()
const listeners = new Set<() => void>()
const mounted = new Map<string, number>()
let checkTimer: ReturnType<typeof setTimeout> | null = null
let recheckTimer: ReturnType<typeof setTimeout> | null = null
let changedPaths = new Set<string>()
let isWatching = false

const checkKey = (root: string | null, raw: string) => `${root ?? ''}\n${raw}`

const notify = () => {
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const sameResult = (a: ResolvedPath | null | undefined, b: ResolvedPath | null) =>
  a === b || (a != null && b !== null && a.path === b.path && a.isDir === b.isDir)

const chunked = <T>(items: Array<T>, size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))

const runChecks = async () => {
  checkTimer = null
  const byRoot = new Map<string | null, Array<PathCheck>>()
  for (const check of queued.values()) byRoot.set(check.root, [...(byRoot.get(check.root) ?? []), check])
  queued.clear()
  const batches = Array.from(byRoot, ([root, items]) =>
    chunked(items, MAX_CHECK_BATCH).map((chunk) => ({ root, chunk }))
  ).flat()
  let changed = false
  await Promise.all(
    batches.map(async ({ root, chunk }) => {
      let results: Array<ResolvedPath | null>
      try {
        results = await ipc.fsResolvePaths(root, chunk.map((check) => check.raw))
      } catch (error) {
        console.error('Could not check paths', error)
        recheckTimer ??= setTimeout(recheck, RECHECK_DELAY_MS * 10)
        return
      }
      chunk.forEach((check, index) => {
        const result = results[index] ?? null
        if (!checks.has(checkKey(check.root, check.raw)) || sameResult(check.result, result)) return
        checks.set(checkKey(check.root, check.raw), { ...check, result })
        changed = true
      })
    })
  )
  if (changed) notify()
}

const queueCheck = (check: PathCheck) => {
  queued.set(checkKey(check.root, check.raw), check)
  checkTimer ??= setTimeout(() => void runChecks(), CHECK_DELAY_MS)
}

// A missing path may appear and a found one may go, so both are asked again; the old answer shows meanwhile.
const recheck = () => {
  recheckTimer = null
  const changed = changedPaths
  changedPaths = new Set()
  for (const [key, check] of checks) {
    if (!mounted.has(key)) continue
    if (check.result == null || changed.has(check.result.path)) queueCheck(check)
  }
}

const watchChanges = () => {
  if (isWatching) return
  isWatching = true
  void ipc.onFsChanged((paths) => {
    for (const path of paths) changedPaths.add(path)
    recheckTimer ??= setTimeout(recheck, RECHECK_DELAY_MS)
  })
}

const requestCheck = (root: string | null, raw: string) => {
  const key = checkKey(root, raw)
  if (checks.has(key)) return
  const check: PathCheck = { root, raw, result: undefined }
  checks.set(key, check)
  watchChanges()
  queueCheck(check)
}

// `undefined` while the first check runs, `null` when the path does not exist.
export const usePathTarget = (raw: string | null, root: string | null) => {
  const key = raw === null ? null : checkKey(root, raw)
  const result = useSyncExternalStore(subscribe, () => (key === null ? null : checks.get(key)?.result))

  useEffect(() => {
    if (raw === null) return
    const key = checkKey(root, raw)
    mounted.set(key, (mounted.get(key) ?? 0) + 1)
    requestCheck(root, raw)
    return () => {
      const count = (mounted.get(key) ?? 1) - 1
      if (count > 0) mounted.set(key, count)
      else {
        mounted.delete(key)
        checks.delete(key)
      }
    }
  }, [raw, root])

  return result
}

const resolvePath = async (ref: PathRef, root: string | null) => {
  const known = checks.get(checkKey(root, ref.raw))?.result
  if (known !== undefined) return known
  const [found] = await ipc.fsResolvePaths(root, [ref.raw])
  return found ?? null
}

export const PathScopeContext = createContext<PathScope | null>(null)

export const usePathScope = () => useContext(PathScopeContext)

export const useSessionPathScope = (sessionId: string) => {
  const root = useWorkspace((state) => {
    const session = state.sessions.find((item) => item.id === sessionId)
    return session ? sessionRootIn(state.projects, session) : null
  })
  const key = useWorkspace((state) => {
    const session = state.sessions.find((item) => item.id === sessionId)
    return session ? locationKeyOf(session) : null
  })

  return useMemo<PathScope>(() => ({ root, key }), [root, key])
}

const locationRoot = (key: LocationKey) =>
  useWorkspace.getState().projects.find((project) => project.id === key)?.path ?? key

const treeLocation = (path: string, scope: PathScope | null) => {
  const holds = (root: string) => root !== path && isInside(root, path)
  if (scope?.key != null && holds(locationRoot(scope.key))) return scope.key
  const owners = useWorkspace
    .getState()
    .projects.filter((project) => holds(project.path))
    .sort((a, b) => b.path.length - a.path.length)
  return owners[0]?.id ?? null
}

const showLocation = (key: LocationKey) => {
  const workspace = useWorkspace.getState()
  if (workspace.activeProjectKey !== key) workspace.setActiveProjectKey(key)
}

export const openResolvedPath = (target: ResolvedPath, ref: PathRef, scope: PathScope | null) => {
  const location = treeLocation(target.path, scope)
  if (location !== null) {
    showLocation(location)
    useLayout.getState().showRightSidebar('files')
  }
  if (!target.isDir) {
    if (ref.line === null) useEditor.getState().openFile(target.path)
    else revealInFile(target.path, { line: ref.line, column: (ref.column ?? 1) - 1, length: 0 })
  } else if (location === null) {
    revealInFinder(target.path)
  }
  if (location !== null) revealInTree(target.path)
}

export const openPathLink = async (href: string, scope: PathScope | null) => {
  const ref = parsePathRef(href, true)
  if (!ref) return false
  try {
    const target = await resolvePath(ref, scope?.root ?? null)
    if (!target) return false
    openResolvedPath(target, ref, scope)
    return true
  } catch (error) {
    console.error('Could not open the path', href, error)
    return false
  }
}

const isShellLanguage = (language: string): language is ShellLanguage =>
  SHELL_LANGUAGES.some((shell) => shell === language)

const trimBlankLines = (lines: Array<string>) => {
  const first = lines.findIndex((line) => line.trim() !== '')
  if (first === -1) return []
  const last = lines.findLastIndex((line) => line.trim() !== '')
  return lines.slice(first, last + 1)
}

export const shellCommand = (code: string, language: string) => {
  const shell = language.toLowerCase()
  if (!isShellLanguage(shell)) return null
  const text = code.replace(/\r\n/g, '\n')
  if (HIDDEN_CONTROL.test(text)) return null
  const lines = text.split('\n')
  const commands =
    shell === 'console'
      ? lines.filter((line) => line.startsWith('$ ')).map((line) => line.slice(2))
      : lines.map((line) => (line.startsWith('$ ') ? line.slice(2) : line))
  const kept = trimBlankLines(commands)
  return kept.length > 0 ? kept.join('\n') : null
}

export const runShellCommand = (command: string, scope: PathScope | null) => {
  if (scope?.key != null) showLocation(scope.key)
  newTerminal(scope?.root ?? null, scope ? scope.key : undefined, { command })
  useLayout.getState().setTerminalOpen(true)
}
