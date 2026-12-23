import { msg } from '@lingui/core/macro'
import { revealInFile } from '@/features/editor/buffers'
import { onFilesChanged } from '@/features/environments/utils'
import { isInside, relativeTo } from '@/features/files/paths'
import { SEVERITIES, codeLabel } from '@/features/language-server/protocol'
import type { LspDiagnostic } from '@/features/language-server/types'
import { onServerReport, serverRootOf } from '@/features/language-server/utils'
import { useNewThread } from '@/features/new-thread/store'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation } from '@/features/workspace/types'
import type { WorkspaceChoice } from '@/features/worktrees/types'
import { ipc } from '@/lib/ipc'
import type { ProjectCheck } from '@/lib/ipc'
import { CHECKED_FILES, coverageOf, errorsToKeep } from './coverage'
import { NO_PROBLEMS, fileOf, withFiles } from './list'
import { buildFixPrompt } from './prompt'
import { useProblems } from './store'
import type { Problem, ProblemFile } from './types'

const FLUSH_MS = 100
const MAX_LOOKED_UP = 200
const CHECK = 'check'

type Source = { isMain: boolean; problems: ReadonlyArray<Problem> }

type Found = {
  byPath: Map<string, Map<string, Source>>
  stale: Set<string>
  dirty: Set<string>
  timer: ReturnType<typeof setTimeout> | undefined
}

const found = new Map<string, Found>()

const foundIn = (root: string) => {
  const known = found.get(root)
  if (known) return known
  if (found.size === 0) void onFilesChanged(handleFilesChanged)
  const next: Found = { byPath: new Map(), stale: new Set(), dirty: new Set(), timer: undefined }
  found.set(root, next)
  return next
}

const flush = (root: string) => {
  const { byPath, stale, dirty } = foundIn(root)
  const changed = new Map<string, ProblemFile | null>()
  for (const path of dirty) {
    const sources = [...(byPath.get(path)?.values() ?? [])].map((source) => source.problems)
    changed.set(path, fileOf(path, sources, stale.has(path)))
  }
  dirty.clear()
  const { byRoot, setProblems } = useProblems.getState()
  setProblems(root, withFiles(byRoot[root] ?? NO_PROBLEMS, changed))
}

// A server reports a whole project file by file, so many reports make one update.
const touch = (root: string, path: string) => {
  const project = foundIn(root)
  project.dirty.add(path)
  project.timer ??= setTimeout(() => {
    project.timer = undefined
    flush(root)
  }, FLUSH_MS)
}

const setSource = (root: string, path: string, name: string, source: Source | null) => {
  const { byPath, stale } = foundIn(root)
  const sources = byPath.get(path) ?? new Map<string, Source>()
  if (source) sources.set(name, source)
  else sources.delete(name)
  if (sources.size > 0) byPath.set(path, sources)
  else {
    byPath.delete(path)
    stale.delete(path)
  }
  touch(root, path)
}

const toProblem = (item: LspDiagnostic): Problem | null => {
  const severity = SEVERITIES[item.severity ?? 1] ?? 'error'
  if (severity !== 'error' && severity !== 'warning') return null
  const { start, end } = item.range
  return {
    line: start.line + 1,
    column: start.character,
    length: start.line === end.line ? Math.max(end.character - start.character, 0) : 0,
    severity,
    message: item.message,
    code: codeLabel(item)
  }
}

const isOwnFile = (root: string, path: string) => isInside(root, path) && !path.includes('/node_modules/')

onServerReport(({ root, server, isMain, path, items }) => {
  const project = foundIn(root)
  if (path === null) {
    for (const [known, sources] of project.byPath) if (sources.has(server)) setSource(root, known, server, null)
    return
  }
  if (!isOwnFile(root, path)) return
  const problems = items.flatMap((item) => toProblem(item) ?? [])
  if (isMain) {
    project.stale.delete(path)
    if (project.byPath.get(path)?.has(CHECK)) setSource(root, path, CHECK, null)
  }
  const isKept = problems.length > 0 || (isMain && serverRootOf(path) !== null)
  if (isKept || project.byPath.get(path)?.has(server)) {
    setSource(root, path, server, isKept ? { isMain, problems } : null)
  }
})

const isWatchedByServer = (path: string, sources: ReadonlyMap<string, Source>) =>
  serverRootOf(path) !== null && [...sources.values()].some((source) => source.isMain)

const markChanged = async (root: string, project: Found, paths: ReadonlyArray<string>) => {
  const listed = paths.filter((path) => {
    const sources = project.byPath.get(path)
    return sources !== undefined && !(serverRootOf(path) !== null && !sources.has(CHECK))
  })
  for (const path of listed) {
    project.stale.add(path)
    touch(root, path)
  }
  if (listed.length === 0) return
  const asked = listed.slice(0, MAX_LOOKED_UP)
  const there = await ipc.fsResolvePaths(null, asked)
  asked.forEach((path, index) => {
    if (there[index]) return
    for (const name of project.byPath.get(path)?.keys() ?? []) setSource(root, path, name, null)
  })
}

const handleFilesChanged = (paths: ReadonlyArray<string>) => {
  for (const [root, project] of found) {
    const own = paths.filter((path) => isOwnFile(root, path))
    if (own.length === 0) continue
    markChanged(root, project, own).catch((error: unknown) => console.error('Could not look at the files', error))
    const { checks, setCheck } = useProblems.getState()
    const check = checks[root]
    const isCode = own.some((path) => Object.values(CHECKED_FILES).some((pattern) => pattern.test(path)))
    if (isCode && check && (check.isRunning || check.checkedAt !== null) && !check.isOld)
      setCheck(root, { isOld: true })
  }
}

const takeCheck = (root: string, { problems, runs, isCut }: ProjectCheck) => {
  const { byPath, stale } = foundIn(root)
  const checked = new Map<string, Array<Problem>>()
  for (const { path, ...problem } of problems) {
    if (!isOwnFile(root, path)) continue
    const items = checked.get(path)
    if (items) items.push(problem)
    else checked.set(path, [problem])
  }
  for (const [path, sources] of byPath) {
    const coverage = isCut ? 'partly' : coverageOf(runs, path)
    const before = sources.get(CHECK)
    const now = checked.get(path) ?? []
    const isKept = coverage === 'partly' && before !== undefined && !isWatchedByServer(path, sources)
    const kept = isKept ? errorsToKeep(before.problems, now) : []
    if (kept.length > 0) checked.set(path, [...kept, ...now])
    else if (before) setSource(root, path, CHECK, null)
    if (coverage !== 'fully' || !stale.has(path)) continue
    for (const [name, source] of sources) if (source.isMain) setSource(root, path, name, null)
    stale.delete(path)
  }
  for (const [path, items] of checked) {
    if (isWatchedByServer(path, byPath.get(path) ?? new Map<string, Source>())) continue
    setSource(root, path, CHECK, { isMain: false, problems: items })
  }
}

const checkRuns = new Map<string, number>()

// A worktree goes by the answer for the project it checks out.
export const checkKeyOf = ({ root, project }: Pick<ActiveLocation, 'root' | 'project'>) => project?.path ?? root

export const answerCheck = (key: string, isAllowed: boolean) => {
  const { projectChecks, update } = useSettings.getState()
  update({ projectChecks: { ...projectChecks, [key]: isAllowed } })
}

export const checkProject = async (location: Pick<ActiveLocation, 'root' | 'project'>) => {
  if (useSettings.getState().projectChecks[checkKeyOf(location)] !== true) return
  const { root } = location
  const run = (checkRuns.get(root) ?? 0) + 1
  checkRuns.set(root, run)
  const isCurrent = () => checkRuns.get(root) === run
  const { setCheck } = useProblems.getState()
  setCheck(root, { isRunning: true, isOld: false, error: null })
  try {
    const result = await ipc.projectCheck(root)
    if (!isCurrent()) return
    takeCheck(root, result)
    const { runs, skipped, isCut } = result
    setCheck(root, { isRunning: false, runs, skipped, isCut, checkedAt: Date.now() })
  } catch (error) {
    if (isCurrent()) setCheck(root, { isRunning: false, error: String(error) })
  }
}

export const stopCheck = (root: string) => {
  checkRuns.set(root, (checkRuns.get(root) ?? 0) + 1)
  useProblems.getState().setCheck(root, { isRunning: false })
  ipc.projectCheckStop(root).catch((error: unknown) => console.error('Could not stop the check', error))
}

export const relativeName = (root: string, path: string) => (isInside(root, path) ? relativeTo(root, path) : path)

export const openProblem = (path: string, { line, column, length }: Problem, isPreview: boolean) =>
  revealInFile(path, { line, column, length }, { isPreview })

// A new thread with the message written, for the person to read and send. Outside a worktree the thread goes where
// new threads go, unless `mainFolder` says that only the project folder has what the message is about.
export const writeToAgent = (
  { root, project }: ActiveLocation,
  prompt: string,
  mainFolder: WorkspaceChoice | null = null
) => {
  const worktree = useWorkspace.getState().threads.find((thread) => thread.worktree?.path === root)?.worktree
  useNewThread
    .getState()
    .open(
      project?.id ?? NO_PROJECT,
      prompt,
      worktree?.path ? { kind: 'existing', worktree: { ...worktree, path: worktree.path } } : mainFolder
    )
}

export const fixWithAgent = (location: ActiveLocation, files: ReadonlyArray<ProblemFile>) =>
  writeToAgent(location, buildFixPrompt(location.root, files))

registerCommands([
  {
    id: 'view.problems',
    title: msg`Show problems`,
    category: 'View',
    defaultKeys: keys('Ctrl+Shift+KeyM'),
    when: 'always',
    run: () => useLayout.getState().showRightSidebar('problems')
  }
])
