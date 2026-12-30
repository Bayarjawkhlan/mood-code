import type { DatabaseQuery, DatabaseRows, DatabaseTable, FileEntry } from '@mood-code/protocol'

type Node = { [name: string]: Node | string | number }

const AFTER_SUBAGENT = `# Architect Main Flow: after the spec is written

### After the spec is written

**Check your own work before presenting**: Read the spec once more as the person who will build it.

- All modes: \`## Summary\` (the plain words humans read first) matches the decision.
- Design mode: every acceptance criterion can be checked by \`/check verify\`.
- Plan mode: each step names the files it touches.

## Present

1. Say what you decided and why, in two sentences.
2. List what is still open, if anything.
3. Ask: "Build it now with \`/develop\`, or change something first?"

> Never start building from this skill. \`/develop\` owns implementation.

## When the owner pushes back

- Ask which criterion is wrong, then edit only that part.
- Keep the ADR when the decision stands; supersede it when it does not.
`

const MAIN_RS = `use tauri::Manager;

mod remote;
mod store;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let state = store::load(app.path().app_data_dir()?)?;
            app.manage(state);
            remote::start_if_enabled(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![remote::remote_status, remote::remote_pair])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
`

const IPC_TS = `import { invoke } from '@tauri-apps/api/core'

export type Thread = { id: string; title: string; status: 'idle' | 'running' }

// Commands are named after the Rust functions in src-tauri/src/lib.rs.
export async function listThreads(projectId: string): Promise<Array<Thread>> {
  return invoke('list_threads', { projectId })
}

export function openUrl(url: string) {
  if (url.startsWith('file://')) return openInEditor(url)
  return invoke('plugin:opener|open_url', { url })
}

function openInEditor(url: string) {
  const path = decodeURIComponent(new URL(url).pathname)
  return invoke('open_in_editor', { path, line: 1 })
}
`

const PACKAGE_JSON = `{
  "name": "mood-code",
  "private": true,
  "type": "module",
  "scripts": {
    "app": "pnpm --filter @mood-code/desktop run app",
    "build": "pnpm --recursive run build",
    "check-types": "pnpm --recursive run check-types"
  }
}
`

// One small file of every kind the shared viewers show, to look at them without a desktop.
const SAMPLES = {
  'flow.mmd': 'flowchart LR\n  Phone --> Relay --> Desktop\n  Desktop --> Agent\n',
  'logo.svg':
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#4b6aea"/></svg>\n',
  'notes.ipynb': JSON.stringify({
    nbformat: 4,
    metadata: { language_info: { name: 'python' } },
    cells: [
      { cell_type: 'markdown', source: ['# Usage\n', 'Tokens **per day**.'] },
      {
        cell_type: 'code',
        execution_count: 1,
        source: ['print(6 * 7)'],
        outputs: [{ output_type: 'stream', name: 'stdout', text: ['42\n'] }]
      }
    ]
  }),
  'page.html': '<!doctype html>\n<title>Page</title>\n<h1>Page</h1>\n<p>A page with <code>no</code> network.</p>\n',
  'shape.obj': 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n',
  'shop.db': 'rows come from mockRows',
  'usage.csv': `day,model,tokens\n${Array.from({ length: 400 }, (_, day) => `${day + 1},${day % 3 === 0 ? 'Opus' : 'Sonnet'},${(day * 7919) % 90_000}`).join('\n')}\n`
}

const TREE: Node = {
  '.agents': {
    skills: {
      architect: {
        'agent-modes': { 'design.md': '# Design mode\n' },
        agents: { 'reviewer.md': '# Reviewer\n' },
        internal: {
          'after-subagent.md': AFTER_SUBAGENT,
          'design-conversation.md': '# Design conversation\n\nAsk one question at a time.\n',
          'tool-discovery.md': '# Tool discovery\n'
        },
        'agent-prompt.md': '# Agent prompt\n',
        'SKILL.md': '---\nname: architect\n---\n\n# Architect\n',
        'spec-template.md': '# NNNN. Title\n\n## Summary\n'
      },
      audit: { 'SKILL.md': '# Audit\n' },
      check: { 'SKILL.md': '# Check\n' },
      debug: { 'SKILL.md': '# Debug\n' },
      develop: { 'SKILL.md': '# Develop\n' },
      'rust-async-patterns': { 'SKILL.md': '# Rust async patterns\n' }
    }
  },
  '.claude': { 'settings.json': '{\n  "permissions": {}\n}\n' },
  '.vscode': { 'extensions.json': '{\n  "recommendations": ["tauri-apps.tauri-vscode"]\n}\n' },
  dist: { 'bundle.js': 3_400_000 },
  docs: {
    adr: { '0016-direct-encrypted-phone-connection.md': '# 0016. Phones connect straight to the desktop\n' },
    'PRD.md': '# Mood Code\n\nAn agent harness and code editor in one window.\n'
  },
  node_modules: { '.modules.yaml': 'layoutVersion: 5\n' },
  'design notes': { 'phone parity.md': '# Phone parity\n' },
  public: { 'icon.png': -1 },
  src: {
    lib: { 'ipc.ts': IPC_TS },
    features: { chat: { 'markdown.tsx': 'export function Markdown() {\n  return null\n}\n' } },
    'main.tsx': "import { createRoot } from 'react-dom/client'\n"
  },
  samples: SAMPLES,
  'src-tauri': { src: { 'lib.rs': MAIN_RS }, 'Cargo.toml': '[package]\nname = "mood-code"\nedition = "2024"\n' },
  '.gitignore': 'node_modules\ndist\n.DS_Store\n',
  '.ignore': 'graft/.cache\n',
  'AGENTS.md': '# Mood Code\n\nA Tauri 2 desktop app.\n\n## Always apply\n\n- `pnpm` only.\n',
  'CLAUDE.md': '@AGENTS.md\n',
  'GLOSSARY.md': '# Glossary\n\n- **Thread**: one conversation with an agent.\n',
  'package.json': PACKAGE_JSON,
  'README.md': '# Mood Code\n'
}

const GENERATED = Array.from({ length: 160 }, (_, index) =>
  index % 4 === 2 ? `const row = columns.map((column) => format(column, ${(index - 2) / 4}))` : `  table.push(${index})`
).join('\n')

function resolve(path: string): Node | string | number | undefined {
  if (path.startsWith('packages/generated/')) return GENERATED
  let node: Node | string | number | undefined = TREE
  for (const part of path.split('/').filter(Boolean)) {
    if (typeof node !== 'object') return undefined
    node = node[part]
  }
  return node
}

export function mockList(path: string): FileEntry[] | null {
  const node = resolve(path)
  if (typeof node !== 'object') return null
  return Object.entries(node).map(([name, child]) => ({
    name,
    kind: typeof child === 'object' ? 'directory' : 'file',
    size: typeof child === 'string' ? child.length : typeof child === 'number' ? Math.abs(child) : null
  }))
}

export function mockPaths(): { path: string; kind: 'file' | 'directory' }[] {
  const walk = (node: Node, parent: string): { path: string; kind: 'file' | 'directory' }[] =>
    Object.entries(node).flatMap(([name, child]) => {
      const path = parent ? `${parent}/${name}` : name
      if (name === 'node_modules' || name === 'dist') return []
      if (typeof child !== 'object') return [{ path, kind: 'file' as const }]
      return [{ path, kind: 'directory' as const }, ...walk(child, path)]
    })
  return walk(TREE, '')
}

export function mockRead(path: string, maxBytes: number) {
  const node = resolve(path)
  if (node === undefined || typeof node === 'object') return null
  if (typeof node === 'number' && node < 0) return { text: null, binary: true, size: 48_213, truncated: false }
  if (typeof node === 'number') {
    const line = 'export const chunk = [1, 2, 3].map((value) => value * 2) // minified bundle line\n'
    return { text: line.repeat(Math.floor(maxBytes / line.length / 64)), binary: false, size: node, truncated: true }
  }
  return { text: node, binary: false, size: node.length, truncated: false }
}

export function mockPiece(path: string, offset: number, maxBytes: number) {
  const node = resolve(path)
  if (typeof node !== 'string') return null
  const bytes = new TextEncoder().encode(node)
  const data = btoa(String.fromCharCode(...bytes.subarray(offset, offset + maxBytes)))
  return { offset, size: bytes.length, modifiedMs: 1, data }
}

const SHOP: DatabaseTable = { name: 'orders', columns: ['id', 'customer', 'total'] }

export const mockTables = () => [SHOP]

export function mockRows({ offset, limit, search, sortColumn, isDescending }: DatabaseQuery): DatabaseRows {
  const rows = Array.from({ length: 1200 }, (_, index) => [
    String(index + 1),
    `Customer ${(index * 37) % 101}`,
    index % 9 === 0 ? null : String((index * 7919) % 900)
  ]).filter((row) => row.some((cell) => cell?.toLowerCase().includes(search.toLowerCase())))
  const column = sortColumn === null ? -1 : SHOP.columns.indexOf(sortColumn)
  if (column >= 0) {
    rows.sort((a, b) => (a[column] ?? '').localeCompare(b[column] ?? '', undefined, { numeric: true }))
    if (isDescending) rows.reverse()
  }
  return { rows: rows.slice(offset, offset + limit), total: rows.length, hasMore: offset + limit < rows.length }
}
