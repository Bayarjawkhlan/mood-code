import { LSPClient, Workspace } from '@codemirror/lsp-client'
import type { Transport, WorkspaceFile } from '@codemirror/lsp-client'
import { ChangeSet } from '@codemirror/state'
import type { Text } from '@codemirror/state'
import { t } from '@lingui/core/macro'
import { isRemotePath } from '@/features/environments/mirror'
import { usePlugins } from '@/features/plugins/store'
import { useSettings } from '@/features/settings/store'
import { projectRootOf } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { LspEvent, LspServerInfo } from '@/lib/ipc'
import { REQUEST_TIMEOUT_MS, SYNC_DELAY_MS } from './constants'
import {
  definitionTargets,
  languageIdOf,
  mapDiagnostics,
  pathFromUri,
  splitHover,
  toEditorDiagnostics,
  toPosition,
  uriFromPath
} from './protocol'
import { useLanguageServers } from './store'
import type {
  DefinitionTarget,
  EditorDiagnostic,
  HoverContent,
  LspDiagnostic,
  LspHover,
  LspLocation,
  LspLocationLink
} from './types'

type FileUpdate = ReturnType<Workspace['syncFiles']>[number]

type TrackedDocument = { root: string; languageId: string; doc: Text }

// Every open TypeScript or JavaScript buffer, whether or not its server runs, so a server started later gets them all.
const documents = new Map<string, TrackedDocument>()

// Files outside every project (a library's .d.ts) opened from Go to Definition use the server they came from.
const externalRoots = new Map<string, string>()

const diagnostics = new Map<string, Array<EditorDiagnostic>>()

const diagnosticListeners = new Set<(path: string) => void>()

class SyncedFile implements WorkspaceFile {
  version = 0
  // Edits since `doc` was sent, from `doc` to `latest`; null when they cannot be composed.
  pending: ChangeSet | null = null

  constructor(
    readonly path: string,
    readonly uri: string,
    readonly languageId: string,
    public doc: Text,
    public latest: Text
  ) {}

  getView() {
    return null
  }
}

// The editor keeps one state per group and swaps them in and out of a view, so files are tracked by buffer, not view.
class DocumentWorkspace extends Workspace {
  files: Array<SyncedFile>

  constructor(
    client: LSPClient,
    readonly root: string
  ) {
    super(client)
    this.files = [...documents]
      .filter(([, tracked]) => tracked.root === root)
      .map(([path, tracked]) => new SyncedFile(path, uriFromPath(path), tracked.languageId, tracked.doc, tracked.doc))
  }

  getFile(uri: string) {
    const path = pathFromUri(uri)
    return this.files.find((file) => file.path === path) ?? null
  }

  fileAt(path: string) {
    return this.files.find((file) => file.path === path) ?? null
  }

  syncFiles() {
    const updates: Array<FileUpdate> = []
    for (const file of this.files) {
      if (file.latest === file.doc) continue
      const prevDoc = file.doc
      const { pending } = file
      const fits = pending && pending.length === prevDoc.length && pending.apply(prevDoc).eq(file.latest)
      const changes = fits
        ? pending
        : ChangeSet.of({ from: 0, to: prevDoc.length, insert: file.latest }, prevDoc.length)
      file.doc = file.latest
      file.pending = null
      file.version++
      updates.push({ file, prevDoc, changes })
    }
    return updates
  }

  add(path: string, tracked: TrackedDocument) {
    if (this.fileAt(path)) return
    const file = new SyncedFile(path, uriFromPath(path), tracked.languageId, tracked.doc, tracked.doc)
    this.files.push(file)
    if (this.client.connected) this.client.didOpen(file)
  }

  remove(path: string) {
    const file = this.fileAt(path)
    if (!file) return
    this.files = this.files.filter((item) => item !== file)
    if (this.client.connected) this.client.didClose(file.uri)
  }

  change(path: string, changes: ChangeSet, doc: Text) {
    const file = this.fileAt(path)
    if (!file) return
    const composable = file.pending ? file.pending.newLength === changes.length : file.latest.length === changes.length
    file.pending = composable ? (file.pending ? file.pending.compose(changes) : changes) : null
    file.latest = doc
  }

  // Only the language server's own commands open files; the editor does its own navigation.
  openFile() {}

  closeFile() {}
}

type Connection = {
  root: string
  client: LSPClient | null
  workspace: DocumentWorkspace | null
  syncTimer: ReturnType<typeof setTimeout> | undefined
}

const connections = new Map<string, Connection>()

const isServerInstalled = (installed: ReturnType<typeof usePlugins.getState>['installed']) =>
  installed.typescript?.tools.includes('typescript-language-server') === true

export const isEnabled = () =>
  useSettings.getState().languageFeatures && isServerInstalled(usePlugins.getState().installed)

const setServer = useLanguageServers.getState().setServer

const notifyDiagnostics = (path: string) => {
  for (const listener of diagnosticListeners) listener(path)
}

const setDiagnostics = (path: string, items: Array<EditorDiagnostic> | null) => {
  if (items === null && !diagnostics.has(path)) return
  if (items === null) diagnostics.delete(path)
  else diagnostics.set(path, items)
  notifyDiagnostics(path)
}

const clearRootDiagnostics = (root: string) => {
  for (const [path, tracked] of documents) if (tracked.root === root) setDiagnostics(path, null)
}

// One request in flight at a time keeps the server's messages in order; messages sent meanwhile go in the next batch.
const createTransport = (root: string) => {
  const handlers = new Set<(message: string) => void>()
  let queue: Array<string> = []
  let flushing = false

  const flush = async () => {
    flushing = true
    while (queue.length > 0) {
      const batch = queue
      queue = []
      try {
        await ipc.lspSend(root, batch)
      } catch (error) {
        console.error('Could not reach the language server', error)
      }
    }
    flushing = false
  }

  const transport: Transport = {
    send: (message) => {
      queue.push(message)
      if (!flushing) void flush()
    },
    subscribe: (handler) => {
      handlers.add(handler)
    },
    unsubscribe: (handler) => {
      handlers.delete(handler)
    }
  }
  const receive = (body: string) => {
    for (const handler of handlers) handler(body)
  }
  return { transport, receive }
}

type PublishDiagnostics = { uri: string; version?: number | null; diagnostics: Array<LspDiagnostic> }

const receiveDiagnostics = (workspace: DocumentWorkspace, params: PublishDiagnostics) => {
  const path = pathFromUri(params.uri)
  const file = path ? workspace.fileAt(path) : null
  if (!path || !file) return
  if (typeof params.version === 'number' && params.version !== file.version) return
  // Positions are in the text the server has; edits made since then move them.
  const items = toEditorDiagnostics(file.doc, params.diagnostics)
  setDiagnostics(path, file.pending ? mapDiagnostics(items, file.pending) : items)
}

const failureMessage = (code: number | null, stderr: string) => {
  const last = stderr.trim().split('\n').at(-1)
  if (last) return last
  return code === null ? t`The language server stopped.` : t`The language server stopped with exit code ${code}.`
}

const connectClient = (connection: Connection, info: LspServerInfo, transport: Transport) => {
  const client = new LSPClient({
    rootUri: uriFromPath(connection.root),
    initializationOptions: info.initializationOptions,
    timeout: REQUEST_TIMEOUT_MS,
    workspace: (lspClient) => {
      const workspace = new DocumentWorkspace(lspClient, connection.root)
      connection.workspace = workspace
      return workspace
    },
    notificationHandlers: {
      'textDocument/publishDiagnostics': (_client, params: PublishDiagnostics) => {
        if (connection.workspace) receiveDiagnostics(connection.workspace, params)
        return true
      },
      'window/logMessage': () => true,
      'window/showMessage': () => true
    },
    unhandledNotification: () => {},
    extensions: [
      {
        clientCapabilities: {
          textDocument: { publishDiagnostics: { versionSupport: true, tagSupport: { valueSet: [1, 2] } } }
        }
      }
    ]
  })
  connection.client = client
  client.connect(transport)
}

const startServer = async (root: string, path: string) => {
  const connection: Connection = { root, client: null, workspace: null, syncTimer: undefined }
  connections.set(root, connection)
  setServer(root, { kind: 'starting', download: null })
  const { transport, receive } = createTransport(root)
  const isCurrent = () => connections.get(root) === connection
  const handleEvent = (event: LspEvent) => {
    if (!isCurrent()) return
    switch (event.type) {
      case 'message':
        receive(event.body)
        return
      case 'download': {
        const { name, downloaded, total } = event
        setServer(root, { kind: 'starting', download: { name, downloaded, total } })
        return
      }
      case 'exited':
        connection.client?.disconnect()
        connection.client = null
        connection.workspace = null
        clearRootDiagnostics(root)
        setServer(root, { kind: 'failed', message: failureMessage(event.code, event.stderr) })
    }
  }
  try {
    const started = await ipc.lspStart(root, path, handleEvent)
    if (!isCurrent()) return
    if (started.type === 'noNode') {
      setServer(root, { kind: 'noNode' })
      return
    }
    connectClient(connection, started.server, transport)
    setServer(root, { kind: 'running', info: started.server })
  } catch (error) {
    if (isCurrent()) setServer(root, { kind: 'failed', message: String(error) })
  }
}

const stopServer = (root: string) => {
  const connection = connections.get(root)
  if (!connection) return
  clearTimeout(connection.syncTimer)
  connection.client?.disconnect()
  connections.delete(root)
  clearRootDiagnostics(root)
  setServer(root, null)
  ipc.lspStop(root).catch((error: unknown) => console.error('Could not stop the language server', error))
}

const ensureServer = (root: string, path: string) => {
  if (!isEnabled() || connections.has(root)) return
  void startServer(root, path)
}

const scheduleSync = (connection: Connection) => {
  clearTimeout(connection.syncTimer)
  connection.syncTimer = setTimeout(() => connection.client?.sync(), SYNC_DELAY_MS)
}

// A remote environment's file has no language server here: one would run on this Mac against no folder.
export const rootFor = (path: string) =>
  isRemotePath(path) ? null : (projectRootOf(path) ?? externalRoots.get(path) ?? null)

export const isLanguagePath = (path: string) => !isRemotePath(path) && languageIdOf(path) !== null

export const openDocument = (path: string, doc: Text) => {
  const languageId = languageIdOf(path)
  const root = rootFor(path)
  if (!languageId || !root || documents.has(path)) return
  const tracked = { root, languageId, doc }
  documents.set(path, tracked)
  connections.get(root)?.workspace?.add(path, tracked)
  ensureServer(root, path)
}

export const changeDocument = (path: string, changes: ChangeSet, doc: Text) => {
  const tracked = documents.get(path)
  if (!tracked) return
  tracked.doc = doc
  const current = diagnostics.get(path)
  if (current && current.length > 0) diagnostics.set(path, mapDiagnostics(current, changes))
  const connection = connections.get(tracked.root)
  if (!connection?.workspace) return
  connection.workspace.change(path, changes, doc)
  scheduleSync(connection)
}

export const saveDocument = (path: string) => {
  const tracked = documents.get(path)
  const client = tracked ? connections.get(tracked.root)?.client : null
  if (!client?.connected) return
  client.sync()
  client.notification('textDocument/didSave', { textDocument: { uri: uriFromPath(path) } })
}

export const closeDocument = (path: string) => {
  const tracked = documents.get(path)
  if (!tracked) return
  documents.delete(path)
  externalRoots.delete(path)
  setDiagnostics(path, null)
  connections.get(tracked.root)?.workspace?.remove(path)
  if (![...documents.values()].some((other) => other.root === tracked.root)) stopServer(tracked.root)
}

export const restartServer = (root: string) => {
  const first = [...documents].find(([, tracked]) => tracked.root === root)?.[0]
  useLanguageServers.getState().undismissNotice(root)
  stopServer(root)
  if (first) ensureServer(root, first)
}

export const diagnosticsFor = (path: string): ReadonlyArray<EditorDiagnostic> => diagnostics.get(path) ?? []

export const onDiagnostics = (listener: (path: string) => void) => {
  diagnosticListeners.add(listener)
  return () => {
    diagnosticListeners.delete(listener)
  }
}

export const serverRootOf = (path: string) => documents.get(path)?.root ?? null

const readyClient = (path: string) => {
  const tracked = documents.get(path)
  const connection = tracked ? connections.get(tracked.root) : undefined
  const file = connection?.workspace?.fileAt(path)
  if (!connection?.client?.connected || !file) return null
  connection.client.sync()
  return { client: connection.client, file }
}

// `pos` is an offset in the document as the editor has it now.
export const hoverAt = async (path: string, pos: number): Promise<HoverContent | null> => {
  const ready = readyClient(path)
  if (!ready) return null
  const result = await ready.client.request<unknown, LspHover | null>('textDocument/hover', {
    textDocument: { uri: ready.file.uri },
    position: toPosition(ready.file.doc, pos)
  })
  return result ? splitHover(result) : null
}

export const definitionsAt = async (path: string, pos: number): Promise<Array<DefinitionTarget>> => {
  const ready = readyClient(path)
  if (!ready) return []
  const result = await ready.client.request<unknown, LspLocation | Array<LspLocation | LspLocationLink> | null>(
    'textDocument/definition',
    { textDocument: { uri: ready.file.uri }, position: toPosition(ready.file.doc, pos) }
  )
  const root = documents.get(path)?.root
  const targets = definitionTargets(result)
  if (root) for (const target of targets) if (!projectRootOf(target.path)) externalRoots.set(target.path, root)
  return targets
}

const applyEnabled = () => {
  if (!isEnabled()) {
    for (const root of [...connections.keys()]) stopServer(root)
    return
  }
  for (const [path, tracked] of documents) ensureServer(tracked.root, path)
}

useSettings.subscribe((state, previous) => {
  if (state.languageFeatures !== previous.languageFeatures) applyEnabled()
})

usePlugins.subscribe((state, previous) => {
  if (isServerInstalled(state.installed) !== isServerInstalled(previous.installed)) applyEnabled()
})
