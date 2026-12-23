import type { Text } from '@codemirror/state'
import { t } from '@lingui/core/macro'
import { onBeforeSave } from '@/features/editor/save-steps'
import { useSettings } from '@/features/settings/store'
import { applyServerEdit } from './apply'
import type { EditOutcome, EditRequest } from './apply'
import {
  asAction,
  canRun,
  diagnosticsIn,
  fixKey,
  groupOfAction,
  inMenuOrder,
  isOfKind,
  isSameProblem,
  mergedFixes
} from './code-actions'
import { SAVE_ACTION_MS } from './constants'
import { toPosition } from './protocol'
import { nowAsking } from './stale'
import type { Before } from './stale'
import type { EditorDiagnostic, LspCodeAction, LspCommand, LspDiagnostic } from './types'
import { answerServerEdits, diagnosticsOf, readyClients } from './utils'
import type { ReadyClient } from './utils'
import { onlyPath, serverEditOf } from './workspace-edit'

export type OfferedAction = {
  ready: ReadyClient
  action: LspCodeAction
  before: Before
  // For a fix of a problem the file has several of: all of them, this one too.
  alike: ReadonlyArray<EditorDiagnostic>
}

const rangeOf = (doc: Text, from: number, to: number) => ({ start: toPosition(doc, from), end: toPosition(doc, to) })

const sentBack = (doc: Text, { from, to, sent }: EditorDiagnostic): LspDiagnostic => ({
  ...sent,
  range: rangeOf(doc, from, to)
})

const providerOf = ({ client }: ReadyClient) => {
  const provider = client.serverCapabilities?.codeActionProvider
  return {
    canResolve: typeof provider === 'object' && provider.resolveProvider === true,
    commands: client.serverCapabilities?.executeCommandProvider?.commands ?? []
  }
}

const askFor = async (
  ready: ReadyClient,
  from: number,
  to: number,
  problems: ReadonlyArray<EditorDiagnostic>,
  only?: string
) => {
  const { client, file } = ready
  const { doc } = file
  const { canResolve, commands } = providerOf(ready)
  const result = await client.request<object, Array<LspCodeAction | LspCommand> | null>('textDocument/codeAction', {
    textDocument: { uri: file.uri },
    range: rangeOf(doc, from, to),
    context: {
      diagnostics: problems.map((problem) => sentBack(doc, problem)),
      triggerKind: 1,
      ...(only !== undefined && { only: [only] })
    }
  })
  return (result ?? []).map(asAction).filter((action) => canRun(action, commands, canResolve))
}

// One server that fails or hangs must not take the fixes of the others with it.
const askAll = async <Item>(clients: ReadonlyArray<ReadyClient>, ask: (ready: ReadyClient) => Promise<Array<Item>>) => {
  const answers = await Promise.allSettled(clients.map(ask))
  const [first] = answers
  if (first?.status === 'rejected' && answers.every(({ status }) => status === 'rejected')) throw first.reason
  return answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []))
}

const isFixOf = (action: LspCodeAction, problem: EditorDiagnostic) =>
  action.diagnostics === undefined || action.diagnostics.some((sent) => isSameProblem(sent, problem.sent))

export const actionsAt = async (path: string, from: number, to: number): Promise<Array<OfferedAction>> => {
  const before = nowAsking()
  const found = await askAll(readyClients(path, 'codeActionProvider'), async (ready) => {
    const own = diagnosticsOf(path, ready.server)
    let problems = diagnosticsIn(own, from, to)
    let [start, end] = [from, to]
    // With nothing under the cursor, the problem on its line is meant.
    if (problems.length === 0 && from === to) {
      const line = ready.file.doc.lineAt(Math.min(from, ready.file.doc.length))
      problems = diagnosticsIn(own, line.from, line.to).slice(0, 1)
      if (problems[0]) [start, end] = [problems[0].from, problems[0].to]
    }
    const actions = await askFor(ready, start, end, problems)
    return actions.map((action) => {
      const problem = groupOfAction(action) === 'fix' ? problems.find((item) => isFixOf(action, item)) : undefined
      const alike = problem ? own.filter((item) => isSameProblem(item.sent, problem.sent)) : []
      return { ready, action, before, alike }
    })
  })
  return inMenuOrder(found)
}

export const hasFix = async (path: string, from: number, to: number) => {
  const clients = readyClients(path, 'codeActionProvider')
  const found = await askAll(clients, async (ready) => {
    const problems = diagnosticsIn(diagnosticsOf(path, ready.server), from, to)
    return problems.length > 0 ? askFor(ready, from, to, problems, 'quickfix') : []
  })
  return found.some((action) => groupOfAction(action) === 'fix')
}

// What a running command may change. A server that wants to edit without one is turned down.
type Run = { request: EditRequest; outcome: EditOutcome }

const running = new Map<string, Run>()

const runKey = (server: string, root: string) => `${server}\n${root}`

answerServerEdits(async (server, root, edit) => {
  const run = running.get(runKey(server, root))
  if (!run) return { applied: false, failureReason: 'Nobody asked for this change.' }
  const outcome = await applyServerEdit(serverEditOf(edit), run.request)
  if (outcome !== 'nothing') run.outcome = outcome
  // The next edit of the same command counts from the text this one left.
  run.request = { ...run.request, before: nowAsking() }
  return outcome === 'applied' || outcome === 'nothing'
    ? { applied: true }
    : { applied: false, failureReason: 'The change waits for the user.' }
})

const runCommand = async ({ client, server, root }: ReadyClient, command: LspCommand, request: EditRequest) => {
  const key = runKey(server, root)
  if (running.has(key)) throw new Error(t`The language server is still busy with the last fix.`)
  const run: Run = { request, outcome: 'nothing' }
  running.set(key, run)
  try {
    await client.request('workspace/executeCommand', { command: command.command, arguments: command.arguments ?? [] })
  } catch (error) {
    // Some servers call it a failure when the change waits for a yes.
    if (run.outcome === 'nothing') throw error
  } finally {
    running.delete(key)
  }
  return run.outcome
}

const resolved = async (ready: ReadyClient, action: LspCodeAction) => {
  if (action.edit || !providerOf(ready).canResolve) return action
  return (await ready.client.request<LspCodeAction, LspCodeAction | null>('codeAction/resolve', action)) ?? action
}

type RunOptions = Pick<EditRequest, 'isQuiet' | 'signal'>

export const runAction = async (
  path: string,
  { ready, action, before }: OfferedAction,
  options: RunOptions = {}
): Promise<EditOutcome> => {
  const { server, root } = ready
  const { title, edit, command } = await resolved(ready, action)
  const request = { root, server, path, before, label: { kind: 'fix', from: title, to: '' } as const, ...options }
  const outcome = edit ? await applyServerEdit(serverEditOf(edit), request) : 'nothing'
  const isKnown = command !== undefined && providerOf(ready).commands.includes(command.command)
  if (!isKnown || outcome === 'shown' || outcome === 'elsewhere') return outcome
  const after = await runCommand(ready, command, { ...request, before: edit ? nowAsking() : before })
  return after === 'nothing' ? outcome : after
}

// Asked one problem at a time, since a server has no word for all of a kind; the edits are then made as one step.
export const fixAlike = async (path: string, { ready, action, alike }: OfferedAction) => {
  const before = nowAsking()
  const { server, root, file } = ready
  const wanted = fixKey(action.title)
  const fixes = await Promise.all(
    alike.map(async (problem) => {
      const offered = await askFor(ready, problem.from, problem.to, [problem], 'quickfix')
      const same = offered.find((item) => fixKey(item.title) === wanted)
      if (!same) return null
      const edit = serverEditOf((await resolved(ready, same)).edit)
      return onlyPath(edit) === path ? edit.steps.flatMap((step) => (step.type === 'edit' ? step.edits : [])) : null
    })
  )
  const { edits, done } = mergedFixes(fixes.filter((fix) => fix !== null))
  const label = { kind: 'fix', from: action.title, to: '' } as const
  const edit = serverEditOf({ changes: { [file.uri]: edits } })
  const outcome = await applyServerEdit(edit, { root, server, path, before, label })
  return { done: outcome === 'applied' ? done : 0, total: alike.length }
}

const sourceActions = async (path: string, ready: ReadyClient, kind: string): Promise<Array<OfferedAction>> => {
  const before = nowAsking()
  const { doc } = ready.file
  const actions = await askFor(ready, 0, doc.length, diagnosticsOf(path, ready.server), kind)
  return actions.filter((action) => isOfKind(action.kind, kind)).map((action) => ({ ready, action, before, alike: [] }))
}

// Null when no server of the file knows how.
const runSource = async (path: string, kind: string, options?: RunOptions): Promise<EditOutcome | null> => {
  for (const ready of readyClients(path, 'codeActionProvider')) {
    const [action] = await sourceActions(path, ready, kind)
    if (action) return runAction(path, action, options)
  }
  return null
}

const sortImports = (path: string, options: RunOptions) => runSource(path, 'source.organizeImports', options)

// TypeScript's server only sorts when asked to organize; unused imports are an action of their own.
export const organizeImports = async (path: string): Promise<EditOutcome | null> => {
  const removed = await runSource(path, 'source.removeUnusedImports')
  if (removed === 'shown') return removed
  const sorted = await runSource(path, 'source.organizeImports')
  return removed === 'applied' ? removed : (sorted ?? removed)
}

// One after the other, since each counts from the text the one before left.
export const fixAll = async (path: string): Promise<EditOutcome | null> => {
  let outcome: EditOutcome | null = null
  const count = readyClients(path, 'codeActionProvider').length
  for (let at = 0; at < count; at++) {
    // Asked for again each time, which also tells the server of the last change.
    const ready = readyClients(path, 'codeActionProvider')[at]
    if (!ready) break
    const [action] = await sourceActions(path, ready, 'source.fixAll')
    if (!action) continue
    const next = await runAction(path, action)
    if (outcome === null || next !== 'nothing') outcome = next
    if (next === 'shown') break
  }
  return outcome
}

onBeforeSave(async (path) => {
  if (!useSettings.getState().organizeImportsOnSave) return
  const over = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      over.abort()
      resolve()
    }, SAVE_ACTION_MS)
  })
  const work = sortImports(path, { isQuiet: true, signal: over.signal }).catch((error: unknown) =>
    console.error('Could not organize the imports', error)
  )
  await Promise.race([work, late])
  clearTimeout(timer)
})
