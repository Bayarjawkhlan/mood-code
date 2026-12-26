import type {
  ChangeScope,
  ChangedFileView,
  ChangesView,
  Command,
  CommandResult,
  ProtocolError,
  TurnChanges
} from '@mood-code/protocol'

type Answer = { result: CommandResult } | { error: ProtocolError }

type ChangesCommand = Extract<Command, { type: 'getChanges' | 'getChangePatch' }>

const IPC_PATCH = `@@ -56,10 +56,15 @@ export async function listThreads(projectId: string): Promise<Array<Thread>> {
   return invoke('list_threads', { projectId })
 }
 
-export function openUrl(url: string) {
-  window.open(url)
+// A file link opens in the editor; everything else in the default browser.
+export function openUrl(url: string) {
+  if (url.startsWith('file://')) return openInEditor(url)
+  return invoke('plugin:opener|open_url', { url })
 }
 
+function openInEditor(url: string) {
+  const path = decodeURIComponent(new URL(url).pathname)
+  return invoke('open_in_editor', { path, line: 1 })
+}
@@ -104,6 +109,5 @@ export function watchFolder(path: string) {
 export function unwatchFolder(path: string) {
   return invoke('unwatch_folder', { path })
 }
-// TODO: remove once links open outside the window
-export const LINK_TARGET = '_blank'
+export const LINK_TARGET = null
 `

const MARKDOWN_PATCH = `@@ -80,9 +80,14 @@ function Link({ href, children }: LinkProps) {
   return (
     <a
       href={href}
-      target='_blank'
-      onClick={() => window.open(href)}
+      onClick={(event) => {
+        event.preventDefault()
+        openUrl(href)
+      }}
+      onAuxClick={(event) => event.preventDefault()}
     >
       {children}
     </a>`

const TEST_PATCH = `@@ -0,0 +1,14 @@
+import { expect, it, vi } from 'vitest'
+
+import { openUrl } from './ipc'
+
+vi.mock('@tauri-apps/api/core')
+
+it('opens a web link in the browser', async () => {
+  await openUrl('https://tauri.app')
+  expect(invoke).toHaveBeenCalledWith('plugin:opener|open_url', { url: 'https://tauri.app' })
+})
+
+it('opens a file link in the editor', async () => {
+  await openUrl('file:///Users/me/notes.md')
+})`

const WORKFLOW_PATCH = [
  '@@ -0,0 +1,412 @@',
  ...Array.from({ length: 260 }, (_, index) =>
    index % 12 === 0
      ? `+  build-${index / 12 + 1}:`
      : `+    - run: pnpm step --number ${index} --target aarch64-apple-darwin`
  )
].join('\n')

const DRAFT_PATCH = `@@ -12,5 +12,7 @@ export const useLayout = create<Layout>(() => ({
 export function restore(saved: Saved) {
-  useLayout.setState(saved.panelSizes)
+  const sizes = saved.layout ?? migrate(saved.panelSizes)
+  useLayout.setState({ sizes })
+  return sizes
 }`

type MockFile = ChangedFileView & { patch: string | null; truncated?: boolean }

const file = (
  path: string,
  change: ChangedFileView['change'],
  patch: string | null,
  counts: [number, number] | null,
  extra: Partial<MockFile> = {}
): MockFile => ({
  path,
  change,
  patch,
  added: counts?.[0] ?? null,
  removed: counts?.[1] ?? null,
  binary: patch === null,
  ...extra
})

const LINKS: MockFile[] = [
  file('src/lib/ipc.ts', 'modified', IPC_PATCH, [10, 4]),
  file('src/features/chat/markdown.tsx', 'modified', MARKDOWN_PATCH, [5, 2]),
  file('src/lib/ipc.test.ts', 'added', TEST_PATCH, [14, 0]),
  file('docs/PRD.md', 'renamed', '', [0, 0], { oldPath: 'docs/product/requirements.md' }),
  file('public/icon.png', 'modified', null, null)
]

const RELEASE: MockFile[] = [
  file('.github/workflows/release.yml', 'added', WORKFLOW_PATCH, [412, 0], { truncated: true }),
  file('README.md', 'modified', '@@ -1,1 +1,3 @@\n # Mood Code\n+\n+Release with `pnpm release 0.2.0`.', [2, 0])
]

const LATER: MockFile[] = [
  file('src/features/workspace/store.ts', 'modified', DRAFT_PATCH, [3, 1]),
  file(
    'src/features/workspace/migrate.ts',
    'added',
    '@@ -0,0 +1,2 @@\n+export const migrate = (sizes = {}) =>\n+  sizes',
    [2, 0]
  )
]

export const LINKS_TURN = 41
export const RELEASE_TURN = 42
export const LOST_TURN = 3
const FIRST_NEW_TURN = 60

let turnCounter = FIRST_NEW_TURN
export const nextTurn = () => ++turnCounter

const sum = (files: readonly MockFile[], key: 'added' | 'removed') =>
  files.reduce((total, item) => total + (item[key] ?? 0), 0)

export function turnTotals(turn: number): TurnChanges {
  const files = filesOf({ type: 'turn', turn }) ?? []
  return { turn, files: files.length, added: sum(files, 'added'), removed: sum(files, 'removed') }
}

function filesOf(scope: ChangeScope): MockFile[] | null {
  if (scope.type !== 'turn') return [...LINKS, ...RELEASE]
  if (scope.turn === LINKS_TURN) return LINKS
  if (scope.turn === RELEASE_TURN) return RELEASE
  if (scope.turn > FIRST_NEW_TURN) return LATER
  return null
}

const refuse = (code: ProtocolError['code'], message: string): Answer => ({
  error: { code, message, retryable: false }
})

export function answerChanges(command: ChangesCommand, isRepo: boolean): Answer {
  if (!isRepo) return refuse('invalidState', 'This folder is not a git repository.')
  const files = filesOf(command.scope)
  if (!files) return refuse('notFound', 'There is no snapshot of that turn.')
  if (command.type === 'getChangePatch') {
    const found = files.find((item) => item.path === command.path)
    if (!found) return refuse('notFound', `${command.path} has no changes here.`)
    const { path, patch, binary, truncated = false } = found
    return { result: { type: 'getChangePatch', path, patch, binary, truncated } }
  }
  const isWhole = command.scope.type !== 'turn'
  const omitted = isWhole ? 12 : 0
  const changes: ChangesView = {
    files: files.map(({ patch: _patch, truncated: _truncated, ...view }) => view),
    total: files.length + omitted,
    added: sum(files, 'added') + omitted * 30,
    removed: sum(files, 'removed') + omitted * 7,
    omitted,
    tooLarge: isWhole ? 1 : 0,
    live: isWhole
  }
  return { result: { type: 'getChanges', changes } }
}
