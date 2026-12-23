import { Text } from '@codemirror/state'
import { stateOfDoc } from '@/features/editor/buffers'
import { isInside } from '@/features/files/paths'
import { ipc } from '@/lib/ipc'
import { MOVE_POLL_MS, STARTED_FOR_MOVES } from './constants'
import { matchesFilters } from './file-filters'
import { uriFromPath } from './protocol'
import { stalePaths } from './stale'
import type { FileOperationFilter, LspWorkspaceEdit } from './types'
import {
  cancellable,
  closeDocument,
  isEnabled,
  isStarting,
  mayServe,
  openDocument,
  openTexts,
  rootClients
} from './utils'
import { isEmptyEdit, joinedEdits, serverEditOf } from './workspace-edit'
import type { ServerEdit } from './workspace-edit'

export type FileMove = { from: string; to: string; isDir: boolean }

// A server's own rename does not say whether it is of a folder.
type AskedMove = Omit<FileMove, 'isDir'> & { isDir?: boolean }

const aborted = (signal: AbortSignal) =>
  new Promise<null>((resolve) => {
    if (signal.aborted) resolve(null)
    else signal.addEventListener('abort', () => resolve(null), { once: true })
  })

const pause = () => new Promise((resolve) => setTimeout(resolve, MOVE_POLL_MS))

// The TypeScript server knows only the projects of open files, so one file of each move is open while it is asked.
const openForMove = async (root: string, moves: ReadonlyArray<FileMove>) => {
  const served = (path: string) => STARTED_FOR_MOVES.some((server) => mayServe(path, server))
  let all: ReadonlyArray<string> | null = null
  const paths: Array<string> = []
  for (const { from, isDir } of moves) {
    if (isDir) all ??= await ipc.listFiles(root)
    const path = isDir
      ? all?.map((file) => `${root}/${file}`).find((file) => isInside(from, file) && served(file))
      : from
    if (path !== undefined && served(path) && !paths.includes(path)) paths.push(path)
  }
  const opened: Array<string> = []
  for (const path of paths) {
    if (stateOfDoc(path)) continue
    const read = await ipc.readFile(path)
    if (read.type !== 'text' || stateOfDoc(path)) continue
    openDocument(path, Text.of(read.text.split('\n')))
    opened.push(path)
  }
  return {
    paths,
    close: () => {
      for (const path of opened) if (!stateOfDoc(path)) closeDocument(path)
    }
  }
}

const willRenameFilters = (client: ReturnType<typeof rootClients>[number]['client']) => {
  const operations = client.serverCapabilities?.workspace?.fileOperations
  return (operations?.willRename?.filters ?? []) as ReadonlyArray<FileOperationFilter>
}

export type ImportEdits = {
  edit: ServerEdit
  // Files whose text is another one by now than the one the server counted its places in.
  stale: ReadonlyArray<string>
}

const askServers = async (root: string, moves: ReadonlyArray<AskedMove>, signal: AbortSignal): Promise<ImportEdits> => {
  const asked = rootClients(root).flatMap(({ server, client }) => {
    const filters = willRenameFilters(client)
    const own = moves.filter(({ from, isDir }) => matchesFilters(filters, from, isDir))
    if (own.length === 0) return []
    client.sync()
    const files = own.map(({ from, to }) => ({ oldUri: uriFromPath(from), newUri: uriFromPath(to) }))
    const { promise, cancel } = cancellable<LspWorkspaceEdit | null>(client, 'workspace/willRenameFiles', { files })
    signal.addEventListener('abort', cancel, { once: true })
    return [promise.then((answer) => ({ server, edit: serverEditOf(answer) }))]
  })
  const before = openTexts()
  const answers = await Promise.allSettled(asked)
  const failed = answers.find((answer) => answer.status === 'rejected')
  if (failed && answers.every(({ status }) => status === 'rejected')) throw failed.reason
  const edits = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []))
  return {
    edit: joinedEdits(edits.map(({ edit }) => edit).filter((edit) => !isEmptyEdit(edit))),
    stale: [...new Set(edits.flatMap(({ server, edit }) => stalePaths(edit, { server, root, before })))]
  }
}

const work = async (root: string, moves: ReadonlyArray<FileMove>, signal: AbortSignal): Promise<ImportEdits | null> => {
  const { paths, close } = await openForMove(root, moves)
  try {
    while (!signal.aborted && paths.some((path) => isStarting(path))) await pause()
    if (signal.aborted) return null
    const first = await askServers(root, moves, signal)
    return first.stale.length === 0 || signal.aborted ? first : await askServers(root, moves, signal)
  } finally {
    close()
  }
}

// What has to change in other files for the move, or null when nobody waited for the answer.
export const importEdits = (root: string, moves: ReadonlyArray<FileMove>, signal: AbortSignal) =>
  isEnabled() ? Promise.race([work(root, moves, signal), aborted(signal)]) : Promise.resolve(null)

// rust-analyzer answers the rename of a module with the new file name alone, and has the rest when asked about that move.
export const withImportEdits = async (root: string, edit: ServerEdit, signal: AbortSignal): Promise<ServerEdit> => {
  const moves = edit.steps.flatMap((step) => (step.type === 'rename' ? [{ from: step.from, to: step.to }] : []))
  if (moves.length === 0 || edit.steps.some((step) => step.type === 'edit')) return edit
  const { steps, versions } = (await askServers(root, moves, signal)).edit
  return { steps: [...steps, ...edit.steps], versions: new Map([...versions, ...edit.versions]) }
}
