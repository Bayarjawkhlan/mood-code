import type { PluginProblem } from '@/lib/ipc'

export const problemLine = (problems: ReadonlyArray<PluginProblem>) => {
  const first = problems[0]
  if (!first) return ''
  const line = [first.path, first.message].filter(Boolean).join(': ')
  // A count follows when there are more, so the first one must not end like a sentence.
  return problems.length > 1 ? line.replace(/(?<!\.)\.$/, '') : line
}
