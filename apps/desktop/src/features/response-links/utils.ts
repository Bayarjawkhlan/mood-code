import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { revealInFile } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { isInside } from '@/features/files/paths'
import { revealInFinder, revealInTree } from '@/features/files/utils'
import { useLayout } from '@/features/shell/store'
import { newTerminal } from '@/features/terminal/utils'
import { threadRootIn } from '@/features/threads/utils'
import { locationKeyOf, useWorkspace } from '@/features/workspace/store'
import type { LocationKey } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { ResolvedPath } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { CHECK_DELAY_MS, MAX_CHECK_BATCH, MAX_PATH_LENGTH, RECHECK_DELAY_MS, SHELL_LANGUAGES } from './constants'
import type { PathCheck, PathRef, PathScope, ShellLanguage } from './types'

const NOT_A_PATH = /[\s*?<>|"'`{};,!^\\]/
// Control and bidi characters don't show in the block but the shell acts on them, so such a block gets no Run.
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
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
        results = await ipc.fsResolvePaths(
          root,
          chunk.map((check) => check.raw)
        )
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
    const mountKey = checkKey(root, raw)
    mounted.set(mountKey, (mounted.get(mountKey) ?? 0) + 1)
    requestCheck(root, raw)
    return () => {
      const count = (mounted.get(mountKey) ?? 1) - 1
      if (count > 0) mounted.set(mountKey, count)
      else {
        mounted.delete(mountKey)
        checks.delete(mountKey)
      }
    }
  }, [raw, root])

  return result
}

export const PathScopeContext = createContext<PathScope | null>(null)

export const usePathScope = () => useContext(PathScopeContext)

export const useThreadPathScope = (threadId: string) => {
  const root = useWorkspace((state) => {
    const thread = state.threads.find((item) => item.id === threadId)
    return thread ? threadRootIn(state.projects, thread) : null
  })
  const key = useWorkspace((state) => {
    const thread = state.threads.find((item) => item.id === threadId)
    return thread ? locationKeyOf(thread) : null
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

const openHere = (target: ResolvedPath, ref: PathRef, location: LocationKey | null) => {
  if (location !== null) {
    showLocation(location)
    useLayout.getState().showRightSidebar('files')
  }
  if (!target.isDir) {
    if (ref.line === null) useEditor.getState().openFile(target.path, { isPreview: true })
    else {
      const place = { line: ref.line, column: (ref.column ?? 1) - 1, length: 0 }
      revealInFile(target.path, place, { isPreview: true })
    }
  } else if (location === null) {
    revealInFinder(target.path)
  }
  if (location !== null) revealInTree(target.path)
}

export const openResolvedPath = (target: ResolvedPath, ref: PathRef, scope: PathScope | null) => {
  const location = treeLocation(target.path, scope)
  if (isIdeWindow || location === null || target.isDir) {
    openHere(target, ref, location)
    return
  }
  void ipc
    .ideWindowReveal(location, target.path, ref.line, ref.column)
    .catch(() => false)
    .then((isShown) => {
      if (!isShown) openHere(target, ref, location)
    })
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
