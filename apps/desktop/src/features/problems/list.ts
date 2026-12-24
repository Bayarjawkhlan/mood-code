import type { Problem, ProblemFile, ProblemFilter, ProblemRow, ProjectProblems } from './types'

export const NO_PROBLEMS: ProjectProblems = { files: [], errors: 0, warnings: 0 }

const keyOf = ({ line, column, severity, message }: Problem) => `${line}:${column}:${severity}:${message}`

const inOrder = (a: Problem, b: Problem) => a.line - b.line || a.column - b.column

// A linter and a language server often find the same thing.
export const fileOf = (
  path: string,
  sources: Iterable<ReadonlyArray<Problem>>,
  isStale: boolean
): ProblemFile | null => {
  const found = new Map<string, Problem>()
  for (const problems of sources) {
    for (const problem of problems) {
      const key = keyOf(problem)
      if (!found.has(key)) found.set(key, problem)
    }
  }
  if (found.size === 0) return null
  const problems = [...found.values()].sort(inOrder)
  const errors = problems.filter((problem) => problem.severity === 'error').length
  return { path, problems, errors, warnings: problems.length - errors, isStale }
}

const byPath = (a: ProblemFile, b: ProblemFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

export const withFiles = (
  before: ProjectProblems,
  changed: ReadonlyMap<string, ProblemFile | null>
): ProjectProblems => {
  const kept = new Set<string>()
  const files = before.files.flatMap((file) => {
    const next = changed.get(file.path)
    if (next === undefined) return [file]
    kept.add(file.path)
    return next ? [next] : []
  })
  const added = [...changed].flatMap(([path, file]) => (file && !kept.has(path) ? [file] : []))
  const all = added.length > 0 ? [...files, ...added].sort(byPath) : files
  let errors = 0
  let warnings = 0
  for (const file of all) {
    errors += file.errors
    warnings += file.warnings
  }
  return all.length === 0 ? NO_PROBLEMS : { files: all, errors, warnings }
}

export const filterFiles = (
  files: ReadonlyArray<ProblemFile>,
  { text, errors, warnings }: ProblemFilter,
  nameOf: (path: string) => string
): ReadonlyArray<ProblemFile> => {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0 && errors && warnings) return files
  return files.flatMap((file) => {
    const name = nameOf(file.path).toLowerCase()
    const problems = file.problems.filter((problem) => {
      if (problem.severity === 'error' ? !errors : !warnings) return false
      const said = `${name}\n${problem.message}\n${problem.code ?? ''}`.toLowerCase()
      return words.every((word) => said.includes(word))
    })
    return problems.length === file.problems.length ? [file] : (fileOf(file.path, [problems], file.isStale) ?? [])
  })
}

export const buildRows = (
  files: ReadonlyArray<ProblemFile>,
  collapsed: ReadonlySet<string>
): ReadonlyArray<ProblemRow> => {
  const rows: Array<ProblemRow> = []
  for (const file of files) {
    const isCollapsed = collapsed.has(file.path)
    rows.push({ kind: 'file', id: file.path, file, count: file.problems.length, isCollapsed })
    if (isCollapsed) continue
    for (const problem of file.problems) {
      rows.push({ kind: 'problem', id: `${file.path}\n${keyOf(problem)}`, file, problem })
    }
  }
  return rows
}
