import { LSPClient, Workspace } from '@codemirror/lsp-client'
import type { Transport, WorkspaceFile } from '@codemirror/lsp-client'
import { ChangeSet } from '@codemirror/state'
import type { Text } from '@codemirror/state'
import { t } from '@lingui/core/macro'
import { isRemotePath } from '@/features/environments/mirror'
import { baseName } from '@/features/files/paths'
import { usePlugins } from '@/features/plugins/store'
import { useSettings } from '@/features/settings/store'
import { PLUGIN_SERVER_PREFIX, languageServers, matchesFileType } from '@/features/user-plugins/contributions'
import type { PluginServer } from '@/features/user-plugins/contributions'
import { useUserPlugins } from '@/features/user-plugins/store'
import { projectRootOf } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { LintDiagnostic, LspEvent, LspServerInfo } from '@/lib/ipc'
import {
  CLOSING_MS,
  CODE_ACTION_KINDS,
  LANGUAGE_PLUGINS,
  RELEASE_MS,
  REQUEST_CANCELLED,
  REQUEST_TIMEOUT_MS,
  SAVE_LINTERS,
  SEMANTIC_MODIFIERS,
  SEMANTIC_TYPES,
  SERVERS,
  SERVER_TOOLS,
  SYNC_DELAY_MS
} from './constants'
import {
  configurationSection,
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
  LspCompletionContext,
  LspCompletionItem,
  LspCompletionList,
  LspDiagnostic,
  LspDocumentSymbol,
  LspHover,
  LspLocation,
  LspLocationLink,
  LspSignatureHelp,
  LspSymbolInformation,
  LspWorkspaceEdit
} from './types'

type FileUpdate = ReturnType<Workspace['syncFiles']>[number]

// `servers` are the `plugin/tool` ids that get this file: the installed servers of its language.
type TrackedDocument = { root: string; languageId: string; doc: Text; servers: Array<string> }

// Every open buffer of a language with servers, whether or not one runs, so a server started later gets them all.
const documents = new Map<string, TrackedDocument>()

// Files outside every project (a library's .d.ts) opened from Go to Definition use the server they came from.
const externalRoots = new Map<string, string>()

// Path to server to that server's diagnostics; the editor shows them merged.
const diagnostics = new Map<string, Map<string, Array<EditorDiagnostic>>>()

const diagnosticListeners = new Set<(path: string) => void>()

// Every diagnostic of a server as it sent it, also of files that are not open. No path: all it said is void.
type ServerReport = { root: string; server: string; isMain: boolean; path: string | null; items: Array<LspDiagnostic> }

const reportListeners = new Set<(report: ServerReport) => void>()

export const onServerReport = (listener: (report: ServerReport) => void) => void reportListeners.add(listener)

const tellReport = (root: string, server: string, path: string | null, items: Array<LspDiagnostic>) => {
  for (const listener of reportListeners) listener({ root, server, isMain: isMain(server), path, items })
}

const closedAt = new Map<string, number>()

const readyListeners = new Set<(root: string) => void>()

export const onServerReady = (listener: (root: string) => void) => {
  readyListeners.add(listener)
  return () => {
    readyListeners.delete(listener)
  }
}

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
    readonly root: string,
    readonly server: string
  ) {
    super(client)
    this.files = [...documents]
      .filter(([, tracked]) => tracked.root === root && tracked.servers.includes(server))
      .map(([path, tracked]) => this.fileOf(path, tracked))
  }

  private fileOf(path: string, tracked: TrackedDocument) {
    const languageId = pluginServers.get(this.server)?.languageId ?? tracked.languageId
    return new SyncedFile(path, uriFromPath(path), languageId, tracked.doc, tracked.doc)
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
    const file = this.fileOf(path, tracked)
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
  server: string
  settings: Record<string, unknown> | null
  client: LSPClient | null
  workspace: DocumentWorkspace | null
  syncTimer: ReturnType<typeof setTimeout> | undefined
}

// Keyed by `connectionKey`: one server per project and `plugin/tool`.
const connections = new Map<string, Connection>()

const connectionKey = (server: string, root: string) => `${server}\n${root}`

export const parseConnectionKey = (key: string) => {
  const split = key.indexOf('\n')
  return { server: key.slice(0, split), root: key.slice(split + 1) }
}

let pluginServers = new Map<string, PluginServer>()

const isPluginServer = (server: string) => server.startsWith(PLUGIN_SERVER_PREFIX)

export const serverName = (server: string) =>
  pluginServers.get(server)?.name ?? SERVERS.find((item) => item.id === server)?.name ?? server

const toolOf = (server: string) => SERVER_TOOLS[server] ?? server.slice(server.indexOf('/') + 1)

const servesLanguage = (item: (typeof SERVERS)[number], languageId: string) => {
  if (!('languages' in item)) return true
  const languages: ReadonlyArray<string> = item.languages
  return languages.includes(languageId)
}

const isMain = (server: string) => isPluginServer(server) || SERVERS.find((item) => item.id === server)?.isMain === true

export const isEnabled = () => useSettings.getState().languageFeatures

type Installed = ReturnType<typeof usePlugins.getState>['installed']

// Main servers first, so hover and Go to Definition ask the language server before a linter.
const serversOf = (path: string, languageId: string, installed: Installed) => {
  const plugin = LANGUAGE_PLUGINS[languageId]
  const tools = plugin ? (installed[plugin]?.tools ?? []) : []
  const builtIn = SERVERS.filter(
    (item) => item.id.startsWith(`${plugin}/`) && tools.includes(toolOf(item.id)) && servesLanguage(item, languageId)
  )
    .sort((a, b) => Number(b.isMain) - Number(a.isMain))
    .map((item): string => item.id)
  const added = [...pluginServers.values()].filter((item) => matchesFileType(item.fileTypes, path))
  return [...builtIn, ...added.map((item) => item.id)]
}

const setServer = useLanguageServers.getState().setServer

const notifyDiagnostics = (path: string) => {
  for (const listener of diagnosticListeners) listener(path)
}

const setDiagnostics = (path: string, server: string, items: Array<EditorDiagnostic> | null) => {
  const byServer = diagnostics.get(path)
  if (items === null && !byServer?.has(server)) return
  const next = new Map(byServer)
  if (items === null) next.delete(server)
  else next.set(server, items)
  if (next.size === 0) diagnostics.delete(path)
  else diagnostics.set(path, next)
  notifyDiagnostics(path)
}

const clearConnectionDiagnostics = (connection: Connection) => {
  tellReport(connection.root, connection.server, null, [])
  for (const [path, tracked] of documents)
    if (tracked.root === connection.root) setDiagnostics(path, connection.server, null)
}

const workspaceFolder = (root: string) => ({ uri: uriFromPath(root), name: baseName(root) })

// What the editor tells a server for `initializationOptions` and `workspace/configuration`.
const serverSettings = (server: string, root: string) => {
  switch (server) {
    case 'rust/rust-analyzer': {
      const tools = usePlugins.getState().installed.rust?.tools ?? []
      return { check: { command: tools.includes('clippy') ? 'clippy' : 'check' } }
    }
    case 'typescript/eslint':
      return {
        validate: 'on',
        run: 'onType',
        nodePath: null,
        quiet: false,
        onIgnoredFiles: 'off',
        options: {},
        rulesCustomizations: [],
        format: false,
        problems: { shortenToSingleLine: false },
        codeAction: {
          disableRuleComment: { enable: false, location: 'separateLine' },
          showDocumentation: { enable: false }
        },
        codeActionOnSave: { enable: false, mode: 'all' },
        workingDirectory: { mode: 'location' },
        workspaceFolder: workspaceFolder(root)
      }
    default:
      return null
  }
}

export type EditAnswer = { applied: boolean; failureReason?: string }

type EditHandler = (server: string, root: string, edit: LspWorkspaceEdit) => Promise<EditAnswer>

let handleServerEdit: EditHandler | null = null

// A command of a quick fix makes its change by asking the editor for it.
export const answerServerEdits = (handler: EditHandler) => {
  handleServerEdit = handler
}

type RefreshKind = 'inlayHint' | 'semanticTokens'

const refreshListeners = new Set<(kind: RefreshKind, root: string) => void>()

export const onRefresh = (listener: (kind: RefreshKind, root: string) => void) => {
  refreshListeners.add(listener)
  return () => {
    refreshListeners.delete(listener)
  }
}

const refreshed = (kind: RefreshKind, root: string) => {
  for (const listener of refreshListeners) listener(kind, root)
  return null
}

type ServerRequest = { id: number | string; method: string; params?: { items?: Array<unknown> } }

// The CodeMirror client answers every server request with "method not found"; these servers need a real answer.
const answerRequest = (connection: Connection, request: ServerRequest): unknown => {
  const { server, root, settings } = connection
  switch (request.method) {
    case 'workspace/configuration':
      return (request.params?.items ?? []).map((item) =>
        settings ? configurationSection(settings, item) : serverSettings(server, root)
      )
    case 'workspace/workspaceFolders':
      return [workspaceFolder(root)]
    case 'workspace/inlayHint/refresh':
      return refreshed('inlayHint', root)
    case 'workspace/semanticTokens/refresh':
      return refreshed('semanticTokens', root)
    case 'client/registerCapability':
    case 'client/unregisterCapability':
    case 'window/workDoneProgress/create':
    case 'window/showMessageRequest':
      return null
    default:
      return undefined
  }
}

const answerEdit = async ({ server, root }: Connection, request: ServerRequest): Promise<EditAnswer> => {
  const { edit } = (request.params ?? {}) as { edit?: LspWorkspaceEdit }
  if (!handleServerEdit || !edit) return { applied: false }
  try {
    return await handleServerEdit(server, root, edit)
  } catch (error) {
    return { applied: false, failureReason: serverErrorText(error) }
  }
}

const serverRequest = (body: string): ServerRequest | null => {
  if (!body.includes('"method"') || !body.includes('"id"')) return null
  try {
    const message: unknown = JSON.parse(body)
    if (typeof message !== 'object' || message === null || !('id' in message) || !('method' in message)) return null
    return message as ServerRequest
  } catch {
    return null
  }
}

// One request in flight at a time keeps the server's messages in order; messages sent meanwhile go in the next batch.
const createTransport = (connection: Connection) => {
  const { root, server } = connection
  const handlers = new Set<(message: string) => void>()
  let queue: Array<string> = []
  let flushing = false

  const flush = async () => {
    flushing = true
    while (queue.length > 0) {
      const batch = queue
      queue = []
      try {
        await ipc.lspSend(root, server, batch)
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
    const isEditOnly = server === 'typescript/typescript-language-server'
    const request = isEditOnly && !body.includes('"workspace/applyEdit"') ? null : serverRequest(body)
    if (request?.method === 'workspace/applyEdit') {
      void answerEdit(connection, request).then((result) =>
        transport.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }))
      )
      return
    }
    // The JSON and YAML servers ask here for every schema not on disk; Mood Code never downloads one.
    if (request?.method === 'vscode/content') {
      const message = t`Mood Code uses only its bundled schemas and does not download others.`
      transport.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32803, message } }))
      return
    }
    const answer = request ? answerRequest(connection, request) : undefined
    if (request && answer !== undefined) {
      transport.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: answer }))
      return
    }
    for (const handler of handlers) handler(body)
  }
  return { transport, receive }
}

type PublishDiagnostics = { uri: string; version?: number | null; diagnostics: Array<LspDiagnostic> }

const receiveDiagnostics = (workspace: DocumentWorkspace, server: string, params: PublishDiagnostics) => {
  const path = pathFromUri(params.uri)
  if (!path) return
  const file = workspace.fileAt(path)
  if (!file) {
    // Servers that only look at open files empty a file's list when it closes, but its problems are still there.
    const isClosing = Date.now() - (closedAt.get(path) ?? 0) < CLOSING_MS
    if (params.diagnostics.length > 0 || !isClosing) tellReport(workspace.root, server, path, params.diagnostics)
    return
  }
  if (typeof params.version === 'number' && params.version !== file.version) return
  tellReport(workspace.root, server, path, params.diagnostics)
  // Positions are in the text the server has; edits made since then move them.
  const items = toEditorDiagnostics(file.doc, params.diagnostics)
  setDiagnostics(path, server, file.pending ? mapDiagnostics(items, file.pending) : items)
}

const failureMessage = (code: number | null, stderr: string) => {
  const last = stderr.trim().split('\n').at(-1)
  if (last) return last
  return code === null ? t`The language server stopped.` : t`The language server stopped with exit code ${code}.`
}

const connectClient = (connection: Connection, info: LspServerInfo, transport: Transport) => {
  const client = new LSPClient({
    rootUri: uriFromPath(connection.root),
    initializationOptions: info.initializationOptions ?? serverSettings(connection.server, connection.root),
    timeout: REQUEST_TIMEOUT_MS,
    workspace: (lspClient) => {
      const workspace = new DocumentWorkspace(lspClient, connection.root, connection.server)
      connection.workspace = workspace
      return workspace
    },
    notificationHandlers: {
      'textDocument/publishDiagnostics': (_client, params: PublishDiagnostics) => {
        if (connection.workspace) receiveDiagnostics(connection.workspace, connection.server, params)
        return true
      },
      'window/logMessage': () => true,
      'window/showMessage': () => true
    },
    unhandledNotification: () => {},
    extensions: [
      {
        clientCapabilities: {
          workspace: {
            symbol: {},
            applyEdit: true,
            workspaceEdit: {
              documentChanges: true,
              resourceOperations: ['create', 'rename', 'delete'],
              failureHandling: 'abort',
              normalizesLineEndings: true
            },
            fileOperations: { willRename: true },
            inlayHint: { refreshSupport: true },
            semanticTokens: { refreshSupport: true }
          },
          textDocument: {
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
            references: {},
            implementation: { linkSupport: true },
            typeDefinition: { linkSupport: true },
            publishDiagnostics: { versionSupport: true, dataSupport: true, tagSupport: { valueSet: [1, 2] } },
            rename: { prepareSupport: true, prepareSupportDefaultBehavior: 1 },
            codeAction: {
              isPreferredSupport: true,
              disabledSupport: true,
              dataSupport: true,
              resolveSupport: { properties: ['edit', 'command'] },
              codeActionLiteralSupport: { codeActionKind: { valueSet: [...CODE_ACTION_KINDS] } }
            },
            documentHighlight: {},
            inlayHint: {},
            semanticTokens: {
              requests: { range: true, full: true },
              tokenTypes: [...SEMANTIC_TYPES],
              tokenModifiers: [...SEMANTIC_MODIFIERS],
              formats: ['relative'],
              overlappingTokenSupport: false,
              multilineTokenSupport: false,
              augmentsSyntaxTokens: true
            },
            completion: {
              completionItem: {
                labelDetailsSupport: true,
                resolveSupport: { properties: ['detail', 'documentation', 'additionalTextEdits'] }
              }
            }
          }
        }
      }
    ]
  })
  connection.client = client
  client.connect(transport)
  client.initializing
    .then(() => {
      if (connection.client === client) for (const listener of readyListeners) listener(connection.root)
    })
    .catch((error: unknown) => console.error('The language server did not start', error))
  const { settings } = info
  if (!settings) return
  client.initializing
    .then(() => {
      if (connection.client !== client) return
      // yaml-language-server then asks the editor for http schemas, which it refuses, instead of fetching them.
      if (connection.server === 'yaml/yaml-language-server') client.notification('yaml/registerContentRequest', {})
      client.notification('workspace/didChangeConfiguration', { settings })
    })
    .catch((error: unknown) => console.error('Could not configure the language server', error))
}

const startServer = async (root: string, server: string, path: string) => {
  const key = connectionKey(server, root)
  const connection: Connection = { root, server, settings: null, client: null, workspace: null, syncTimer: undefined }
  connections.set(key, connection)
  setServer(key, { kind: 'starting', download: null })
  const { transport, receive } = createTransport(connection)
  const isCurrent = () => connections.get(key) === connection
  const handleEvent = (event: LspEvent) => {
    if (!isCurrent()) return
    switch (event.type) {
      case 'message':
        receive(event.body)
        return
      case 'download': {
        const { name, downloaded, total } = event
        setServer(key, { kind: 'starting', download: { name, downloaded, total } })
        return
      }
      case 'exited':
        connection.client?.disconnect()
        connection.client = null
        connection.workspace = null
        clearConnectionDiagnostics(connection)
        setServer(key, { kind: 'failed', message: failureMessage(event.code, event.stderr) })
    }
  }
  try {
    const started = await ipc.lspStart(root, path, server, handleEvent)
    if (!isCurrent()) return
    if (started.type === 'noNode') {
      setServer(key, { kind: 'noNode' })
      return
    }
    connection.settings = started.server.settings
    connectClient(connection, started.server, transport)
    setServer(key, { kind: 'running', info: started.server })
  } catch (error) {
    if (isCurrent()) setServer(key, { kind: 'failed', message: String(error) })
  }
}

const stopServer = (key: string, isUnused = false) => {
  const connection = connections.get(key)
  if (!connection) return
  clearTimeout(connection.syncTimer)
  connection.client?.disconnect()
  connections.delete(key)
  if (!isUnused) clearConnectionDiagnostics(connection)
  setServer(key, null)
  ipc
    .lspStop(connection.root, connection.server)
    .catch((error: unknown) => console.error('Could not stop the language server', error))
}

const ensureServer = (root: string, server: string, path: string) => {
  if (!isEnabled() || connections.has(connectionKey(server, root))) return
  void startServer(root, server, path)
}

const isServerInUse = (connection: Connection) =>
  [...documents.values()].some(
    (tracked) => tracked.root === connection.root && tracked.servers.includes(connection.server)
  )

const releases = new Map<string, ReturnType<typeof setTimeout>>()

const releaseSoon = (connection: Connection) => {
  const key = connectionKey(connection.server, connection.root)
  clearTimeout(releases.get(key))
  const release = () => {
    releases.delete(key)
    if (connections.get(key) === connection && !isServerInUse(connection)) stopServer(key, true)
  }
  releases.set(key, setTimeout(release, RELEASE_MS))
}

const scheduleSync = (connection: Connection) => {
  clearTimeout(connection.syncTimer)
  connection.syncTimer = setTimeout(() => connection.client?.sync(), SYNC_DELAY_MS)
}

// A remote environment's file has no language server here: one would run on this Mac against no folder.
const rootFor = (path: string) => (isRemotePath(path) ? null : (projectRootOf(path) ?? externalRoots.get(path) ?? null))

export const isLanguagePath = (path: string) =>
  !isRemotePath(path) &&
  (languageIdOf(path) !== null || [...pluginServers.values()].some((item) => matchesFileType(item.fileTypes, path)))

const connectionsOf = (tracked: TrackedDocument) =>
  tracked.servers.flatMap((server) => connections.get(connectionKey(server, tracked.root)) ?? [])

export const openDocument = (path: string, doc: Text) => {
  // A file of no known language is kept too: a plugin added later may bring a server for it.
  const languageId = languageIdOf(path) ?? 'plaintext'
  const root = rootFor(path)
  if (!root || documents.has(path)) return
  const tracked = { root, languageId, doc, servers: serversOf(path, languageId, usePlugins.getState().installed) }
  documents.set(path, tracked)
  for (const connection of connectionsOf(tracked)) connection.workspace?.add(path, tracked)
  for (const server of tracked.servers) ensureServer(root, server, path)
}

export const changeDocument = (path: string, changes: ChangeSet, doc: Text) => {
  const tracked = documents.get(path)
  if (!tracked) return
  tracked.doc = doc
  const current = diagnostics.get(path)
  if (current) {
    const mapped = new Map([...current].map(([server, items]) => [server, mapDiagnostics(items, changes)]))
    diagnostics.set(path, mapped)
  }
  for (const connection of connectionsOf(tracked)) {
    if (!connection.workspace) continue
    connection.workspace.change(path, changes, doc)
    scheduleSync(connection)
  }
}

const lintDiagnostic = (source: string, item: LintDiagnostic): LspDiagnostic => {
  const line = item.line - 1
  const character = item.column === null ? 0 : item.column - 1
  return {
    // A linter gives a point; the squiggle runs to the end of the line, which clamps.
    range: { start: { line, character }, end: { line, character: Number.MAX_SAFE_INTEGER } },
    severity: { error: 1, warning: 2, info: 3 }[item.severity],
    code: item.code ?? undefined,
    source,
    message: item.message
  }
}

const lintOnSave = async (path: string, tracked: TrackedDocument) => {
  const plugin = LANGUAGE_PLUGINS[tracked.languageId]
  const tools = plugin ? (usePlugins.getState().installed[plugin]?.tools ?? []) : []
  const linters = SAVE_LINTERS.filter((item) => item.id.startsWith(`${plugin}/`) && tools.includes(toolOf(item.id)))
  for (const linter of linters) {
    try {
      const items = await ipc.lintFile(tracked.root, path, linter.id)
      const current = documents.get(path)
      if (current !== tracked) return
      const found = items.map((item) => lintDiagnostic(linter.name, item))
      setDiagnostics(path, linter.id, toEditorDiagnostics(tracked.doc, found))
      tellReport(tracked.root, linter.id, path, found)
    } catch (error) {
      console.error(`Could not run ${linter.name}`, error)
    }
  }
}

export const saveDocument = (path: string) => {
  const tracked = documents.get(path)
  if (!tracked) return
  if (isEnabled()) void lintOnSave(path, tracked)
  for (const { client } of connectionsOf(tracked)) {
    if (!client?.connected) continue
    client.sync()
    client.notification('textDocument/didSave', { textDocument: { uri: uriFromPath(path) } })
  }
}

export const closeDocument = (path: string) => {
  const tracked = documents.get(path)
  if (!tracked) return
  documents.delete(path)
  externalRoots.delete(path)
  closedAt.set(path, Date.now())
  if (diagnostics.delete(path)) notifyDiagnostics(path)
  for (const connection of connectionsOf(tracked)) {
    connection.workspace?.remove(path)
    if (!isServerInUse(connection)) releaseSoon(connection)
  }
}

export const restartServer = (key: string) => {
  const { server, root } = parseConnectionKey(key)
  const first = [...documents].find(([, tracked]) => tracked.root === root && tracked.servers.includes(server))?.[0]
  useLanguageServers.getState().undismissNotice(key)
  stopServer(key)
  if (first) ensureServer(root, server, first)
}

// The connection keys of a file's servers, main server first.
export const serverKeysFor = (path: string) => {
  const tracked = documents.get(path)
  return tracked ? tracked.servers.map((server) => connectionKey(server, tracked.root)) : []
}

export const diagnosticsFor = (path: string): ReadonlyArray<EditorDiagnostic> =>
  [...(diagnostics.get(path)?.values() ?? [])].flat()

export const diagnosticsOf = (path: string, server: string): ReadonlyArray<EditorDiagnostic> =>
  diagnostics.get(path)?.get(server) ?? []

export const onDiagnostics = (listener: (path: string) => void) => {
  diagnosticListeners.add(listener)
  return () => {
    diagnosticListeners.delete(listener)
  }
}

export const serverRootOf = (path: string) => documents.get(path)?.root ?? null

type Capability =
  | 'completionProvider'
  | 'signatureHelpProvider'
  | 'documentSymbolProvider'
  | 'renameProvider'
  | 'codeActionProvider'
  | 'documentHighlightProvider'
  | 'inlayHintProvider'
  | 'semanticTokensProvider'
  | LocationCapability

type LocationCapability = 'referencesProvider' | 'implementationProvider' | 'typeDefinitionProvider'

// A completion or signature request needs the server to have every edit, so it sends the pending ones now.
export const readyClient = (path: string, capability?: Capability) => {
  const tracked = documents.get(path)
  if (!tracked) return null
  for (const connection of connectionsOf(tracked)) {
    const file = connection.workspace?.fileAt(path)
    const { client } = connection
    if (!isMain(connection.server) || !client?.connected || !file) continue
    if (capability && !client.serverCapabilities?.[capability]) continue
    clearTimeout(connection.syncTimer)
    client.sync()
    return { client, file, server: connection.server, root: connection.root }
  }
  return null
}

// Every running server of the file, linters too, since those bring fixes of their own.
export const readyClients = (path: string, capability: Capability) => {
  const tracked = documents.get(path)
  if (!tracked || !isEnabled()) return []
  return connectionsOf(tracked).flatMap((connection) => {
    const file = connection.workspace?.fileAt(path)
    const { client } = connection
    if (!client?.connected || !file || !client.serverCapabilities?.[capability]) return []
    clearTimeout(connection.syncTimer)
    client.sync()
    return [{ client, file, server: connection.server, root: connection.root }]
  })
}

export type ReadyClient = ReturnType<typeof readyClients>[number]

export const offers = (path: string, capability: Capability) => {
  const tracked = documents.get(path)
  return (
    tracked !== undefined &&
    isEnabled() &&
    connectionsOf(tracked).some(({ client }) => client?.connected && client.serverCapabilities?.[capability])
  )
}

export const mayServe = (path: string, server: string) =>
  serversOf(path, languageIdOf(path) ?? 'plaintext', usePlugins.getState().installed).includes(server)

export const isStarting = (path: string) => {
  const tracked = documents.get(path)
  if (!tracked) return false
  const { servers } = useLanguageServers.getState()
  return connectionsOf(tracked).some(({ server, root, client }) => {
    const kind = servers[connectionKey(server, root)]?.kind
    return isMain(server) && (kind === 'starting' || (kind === 'running' && !client?.serverCapabilities))
  })
}

export const rootClients = (root: string) =>
  [...connections.values()].flatMap(({ root: own, server, client }) =>
    own === root && client?.connected ? [{ server, client }] : []
  )

// The text of every open file as the servers were last told, to find out whether it changed while one was working.
export const openTexts = (): ReadonlyMap<string, Text> =>
  new Map([...documents].map(([path, tracked]) => [path, tracked.doc]))

// Why a server cannot do something for a file: none runs, it still starts, or it does not know how.
export const missingHelp = (path: string) => {
  const tracked = documents.get(path)
  const running = tracked && isEnabled() ? connectionsOf(tracked).filter(({ server }) => isMain(server)) : []
  if (running.length === 0) return t`This needs a language server for the file. None is running.`
  if (running.some(({ client }) => client?.connected && client.serverCapabilities))
    return t`The language server of this file cannot do that.`
  return running.some(({ client }) => client?.connected !== false)
    ? t`The language server is still starting. Try again in a moment.`
    : t`This needs a language server for the file. None is running.`
}

export const versionsAt = (server: string, root: string): ReadonlyMap<string, number> =>
  new Map(connections.get(connectionKey(server, root))?.workspace?.files.map((file) => [file.path, file.version]))

const isServerError = (error: unknown): error is { message: string } =>
  typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'

export const serverErrorText = (error: unknown) => {
  const text = isServerError(error) ? error.message : String(error)
  return text === 'Request timed out' ? t`The language server did not answer in time.` : text
}

const isCancelled = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === REQUEST_CANCELLED

export const cancellable = <Result>(client: LSPClient, method: string, params: object) => {
  let isDone = false
  const promise = client.request<object, Result>(method, params).then(
    (result) => {
      isDone = true
      return result
    },
    (error: unknown) => {
      isDone = true
      if (isCancelled(error)) return null
      throw error
    }
  )
  const cancel = () => {
    if (!isDone) client.cancelRequest(params)
  }
  return { promise, cancel }
}

// For what follows the cursor or the view: an answer nobody waits for any more is given up at the server too.
export const askWhile = async <Result>(client: LSPClient, method: string, params: object, signal: AbortSignal) => {
  const { promise, cancel } = cancellable<Result>(client, method, params)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await promise
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

const firstConnected = (path: string, capability: Capability) => {
  const tracked = documents.get(path)
  if (!tracked || !isEnabled()) return null
  return (
    connectionsOf(tracked).find(
      (connection) => isMain(connection.server) && connection.client?.serverCapabilities?.[capability]
    )?.client ?? null
  )
}

// Null when no running server of the file completes, so the editor falls back to words and keywords.
export const completionTriggersFor = (path: string) => {
  const provider = firstConnected(path, 'completionProvider')?.serverCapabilities?.completionProvider
  return provider ? (provider.triggerCharacters ?? []) : null
}

export const signatureTriggersFor = (path: string) => {
  const provider = firstConnected(path, 'signatureHelpProvider')?.serverCapabilities?.signatureHelpProvider
  return provider
    ? { triggers: provider.triggerCharacters ?? [], retriggers: provider.retriggerCharacters ?? [] }
    : null
}

export const requestCompletions = (path: string, pos: number, context: LspCompletionContext) => {
  const ready = readyClient(path, 'completionProvider')
  if (!ready) return null
  const params = { textDocument: { uri: ready.file.uri }, position: toPosition(ready.file.doc, pos), context }
  return cancellable<LspCompletionList | Array<LspCompletionItem> | null>(
    ready.client,
    'textDocument/completion',
    params
  )
}

export const canResolveCompletion = (path: string) => {
  const provider = firstConnected(path, 'completionProvider')?.serverCapabilities?.completionProvider
  return provider?.resolveProvider === true
}

export const resolveCompletion = (path: string, item: LspCompletionItem) => {
  const client = firstConnected(path, 'completionProvider')
  return client?.connected ? cancellable<LspCompletionItem | null>(client, 'completionItem/resolve', item) : null
}

export const signatureHelpAt = (path: string, pos: number, context: object) => {
  const ready = readyClient(path, 'signatureHelpProvider')
  if (!ready) return null
  const params = { textDocument: { uri: ready.file.uri }, position: toPosition(ready.file.doc, pos), context }
  return cancellable<LspSignatureHelp | null>(ready.client, 'textDocument/signatureHelp', params)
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

type Locations = LspLocation | Array<LspLocation | LspLocationLink> | null

const LOCATION_METHODS = {
  definitionProvider: 'textDocument/definition',
  referencesProvider: 'textDocument/references',
  implementationProvider: 'textDocument/implementation',
  typeDefinitionProvider: 'textDocument/typeDefinition'
} as const

// Null when no running server of the file can answer.
export const locationsAt = async (
  capability: keyof typeof LOCATION_METHODS,
  path: string,
  pos: number
): Promise<Array<DefinitionTarget> | null> => {
  // Some servers only announce definitions later, when they have read the project.
  const ready = isEnabled() ? readyClient(path, capability === 'definitionProvider' ? undefined : capability) : null
  if (!ready) return null
  const result = await ready.client.request<unknown, Locations>(LOCATION_METHODS[capability], {
    textDocument: { uri: ready.file.uri },
    position: toPosition(ready.file.doc, pos),
    ...(capability === 'referencesProvider' && { context: { includeDeclaration: true } })
  })
  const root = documents.get(path)?.root
  const targets = definitionTargets(result)
  if (root) for (const target of targets) if (!projectRootOf(target.path)) externalRoots.set(target.path, root)
  return targets
}

export const canListSymbols = (path: string) => firstConnected(path, 'documentSymbolProvider') !== null

export const documentSymbols = async (path: string) => {
  const ready = isEnabled() ? readyClient(path, 'documentSymbolProvider') : null
  if (!ready) return null
  const { doc } = ready.file
  const symbols = await ready.client.request<unknown, Array<LspDocumentSymbol | LspSymbolInformation> | null>(
    'textDocument/documentSymbol',
    { textDocument: { uri: ready.file.uri } }
  )
  return symbols ? { doc, symbols } : null
}

// Every running language server of the project, each answering when it can.
export const projectSymbolRequests = (root: string, query: string) =>
  [...connections.values()].flatMap(({ root: ownRoot, server, client }) => {
    if (ownRoot !== root || !isMain(server) || !client?.connected) return []
    if (!client.serverCapabilities?.workspaceSymbolProvider) return []
    return client.request<unknown, Array<LspSymbolInformation> | null>('workspace/symbol', { query }).catch(() => null)
  })

// Installing or removing a plugin's server, or switching language features, changes which servers each file gets.
const applyServers = () => {
  const { installed } = usePlugins.getState()
  for (const [path, tracked] of documents) {
    const next = isEnabled() ? serversOf(path, tracked.languageId, installed) : []
    for (const server of tracked.servers.filter((item) => !next.includes(item))) {
      connections.get(connectionKey(server, tracked.root))?.workspace?.remove(path)
      setDiagnostics(path, server, null)
    }
    const added = next.filter((item) => !tracked.servers.includes(item))
    tracked.servers = next
    for (const server of added) connections.get(connectionKey(server, tracked.root))?.workspace?.add(path, tracked)
  }
  for (const [key, connection] of [...connections]) if (!isServerInUse(connection) || !isEnabled()) stopServer(key)
  for (const [path, tracked] of documents)
    for (const server of tracked.servers) ensureServer(tracked.root, server, path)
}

useSettings.subscribe((state, previous) => {
  if (state.languageFeatures !== previous.languageFeatures) applyServers()
})

usePlugins.subscribe((state, previous) => {
  if (state.installed !== previous.installed) applyServers()
})

// A server whose command or files changed is an old one: it stops here and `applyServers` starts the new one.
const applyPluginServers = () => {
  const next = new Map(languageServers(useUserPlugins.getState().plugins).map((server) => [server.id, server]))
  const isSame =
    next.size === pluginServers.size &&
    [...next].every(([id, server]) => {
      const known = pluginServers.get(id)
      return known?.version === server.version && known.fileTypes.join() === server.fileTypes.join()
    })
  if (isSame) return
  const previous = pluginServers
  pluginServers = next
  for (const [key, { server }] of [...connections])
    if (isPluginServer(server) && previous.get(server)?.version !== next.get(server)?.version) stopServer(key)
  applyServers()
}

useUserPlugins.subscribe((state, previous) => {
  if (state.plugins !== previous.plugins) applyPluginServers()
})
