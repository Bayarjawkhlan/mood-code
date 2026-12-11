import { BRAND_ICONS } from './brand-icons.ts'

export const TOOL_KINDS = ['command', 'read', 'edit', 'search', 'web', 'task', 'mcp', 'other'] as const

export type ToolKind = (typeof TOOL_KINDS)[number]

export type ToolAction =
  | 'run'
  | 'read'
  | 'list'
  | 'edit'
  | 'write'
  | 'delete'
  | 'move'
  | 'search'
  | 'fetch'
  | 'webSearch'
  | 'todo'
  | 'agent'
  | 'mcp'
  | 'other'

export type BrandSlug = keyof typeof BRAND_ICONS

export type BrandIcon = (typeof BRAND_ICONS)[BrandSlug]

export type McpServer = { id: string; name: string; brand: BrandSlug | null }

// `title` is the cleaned-up tool name for MCP and unknown tools; known tools are worded by their action.
export type ToolCallInfo = {
  kind: ToolKind
  action: ToolAction
  title: string
  server: McpServer | null
  target: string
}

const ACTION_KIND: Record<ToolAction, ToolKind> = {
  run: 'command',
  read: 'read',
  list: 'read',
  edit: 'edit',
  write: 'edit',
  delete: 'edit',
  move: 'edit',
  search: 'search',
  fetch: 'web',
  webSearch: 'web',
  todo: 'task',
  agent: 'task',
  mcp: 'mcp',
  other: 'other'
}

// Lower-cased names from Claude Code, Codex, OpenCode (capitalised by the adapter) and the ACP tool kinds.
const ACTIONS: Record<string, ToolAction> = {
  bash: 'run',
  bashoutput: 'run',
  killshell: 'run',
  killbash: 'run',
  shell: 'run',
  run: 'run',
  execute: 'run',
  exec_command: 'run',
  local_shell: 'run',
  read: 'read',
  notebookread: 'read',
  read_file: 'read',
  view: 'read',
  ls: 'list',
  list: 'list',
  list_dir: 'list',
  edit: 'edit',
  multiedit: 'edit',
  notebookedit: 'edit',
  patch: 'edit',
  apply_patch: 'edit',
  str_replace_based_edit_tool: 'edit',
  write: 'write',
  delete: 'delete',
  move: 'move',
  glob: 'search',
  grep: 'search',
  search: 'search',
  codesearch: 'search',
  webfetch: 'fetch',
  fetch: 'fetch',
  websearch: 'webSearch',
  web_search: 'webSearch',
  todowrite: 'todo',
  todoread: 'todo',
  todo_write: 'todo',
  update_plan: 'todo',
  task: 'agent',
  agent: 'agent',
  spawn_agent: 'agent'
}

const BRAND_ALIASES: Record<string, BrandSlug> = {
  chrome: 'googlechrome',
  chromedevtools: 'googlechrome',
  gdrive: 'googledrive',
  gcal: 'googlecalendar',
  postgres: 'postgresql',
  mongo: 'mongodb',
  k8s: 'kubernetes',
  gcp: 'googlecloud',
  hf: 'huggingface'
}

const SERVER_NAMES: Record<string, string> = { 'mood-code': 'Mood Code', 'chrome-devtools': 'Chrome DevTools' }

const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')

const brandFor = (key: string): BrandSlug | null => {
  if (key in BRAND_ICONS) return key as BrandSlug
  return BRAND_ALIASES[key] ?? null
}

// The whole name first, then two neighbouring words (`google drive`), then single words, so `google_drive_mcp`
// finds Google Drive and not Google.
export const brandOf = (serverName: string): BrandSlug | null => {
  const whole = brandFor(compact(serverName))
  if (whole) return whole
  const words = serverName
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .map(compact)
    .filter(Boolean)
  for (let index = 0; index < words.length - 1; index += 1) {
    const pair = brandFor(`${words[index]}${words[index + 1]}`)
    if (pair) return pair
  }
  for (const word of words) {
    const single = brandFor(word)
    if (single) return single
  }
  return null
}

export const brandIcon = (slug: BrandSlug): BrandIcon => BRAND_ICONS[slug]

// Null when the brand colour would vanish on the background; draw it in the text colour then.
export const brandColor = (slug: BrandSlug, dark: boolean): string | null => {
  const { hex } = BRAND_ICONS[slug]
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
  if (dark ? luminance < 0.06 : luminance > 0.8) return null
  return `#${hex}`
}

const words = (text: string) =>
  text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const titleCase = (text: string) =>
  words(text)
    .split(' ')
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : word))
    .join(' ')

// `claude_ai_Sentry` is a claude.ai connector, `plugin_design_figma` a plugin's server: both show the last part.
export const mcpServerName = (id: string): string => {
  const known = SERVER_NAMES[id]
  if (known) return known
  if (id.startsWith('claude_ai_')) return words(id.slice('claude_ai_'.length))
  if (id.startsWith('plugin_')) return titleCase(id.slice(id.lastIndexOf('_') + 1))
  const key = compact(id)
  return key in BRAND_ICONS ? BRAND_ICONS[key as BrandSlug].title : titleCase(id)
}

export const cleanToolName = (name: string): string => words(name).toLowerCase()

const firstJsonString = (detail: string) => {
  const match = /"[^"]+"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(detail)
  if (!match?.[1]) return null
  return match[1].replace(/\\n/g, ' ').replace(/\\(.)/g, '$1')
}

const shortTarget = (detail: string) => {
  const text = detail.trim()
  if (!text.startsWith('{')) return text
  return firstJsonString(text) ?? ''
}

export const toolCallInfo = (name: string, detail: string): ToolCallInfo => {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (mcp?.[1] && mcp[2]) {
    const serverName = mcpServerName(mcp[1])
    return {
      kind: 'mcp',
      action: 'mcp',
      title: cleanToolName(mcp[2]),
      server: { id: mcp[1], name: serverName, brand: brandOf(serverName) ?? brandOf(mcp[1]) },
      target: shortTarget(detail)
    }
  }
  const action = ACTIONS[name.toLowerCase()] ?? 'other'
  return {
    kind: ACTION_KIND[action],
    action,
    title: cleanToolName(name),
    server: null,
    target: shortTarget(detail)
  }
}

export type RunPartKey =
  | 'command'
  | 'read'
  | 'list'
  | 'edit'
  | 'search'
  | 'fetch'
  | 'webSearch'
  | 'todo'
  | 'agent'
  | 'mcp'
  | 'other'

// `count` is calls, except reads and edits, which count distinct files; `server` is set on an MCP part.
export type RunPart = { key: RunPartKey; count: number; server: McpServer | null }

const PART_OF_ACTION: Record<ToolAction, RunPartKey> = {
  run: 'command',
  read: 'read',
  list: 'list',
  edit: 'edit',
  write: 'edit',
  delete: 'edit',
  move: 'edit',
  search: 'search',
  fetch: 'fetch',
  webSearch: 'webSearch',
  todo: 'todo',
  agent: 'agent',
  mcp: 'mcp',
  other: 'other'
}

const COUNTS_FILES: ReadonlySet<RunPartKey> = new Set(['read', 'edit'])

// Parts keep the order their first call ran in.
export const runParts = (calls: ReadonlyArray<ToolCallInfo>): Array<RunPart> => {
  const parts: Array<RunPart & { targets: Set<string> }> = []
  for (const [index, call] of calls.entries()) {
    const key = PART_OF_ACTION[call.action]
    const part = parts.find((candidate) => candidate.key === key && candidate.server?.id === call.server?.id)
    const target = call.target || `#${index}`
    if (part) {
      part.count += 1
      part.targets.add(target)
    } else {
      parts.push({ key, count: 1, server: call.server, targets: new Set([target]) })
    }
  }
  return parts.map(({ key, count, server, targets }) => ({
    key,
    count: COUNTS_FILES.has(key) ? targets.size : count,
    server
  }))
}

// Distinct kinds in the order they first ran, for the icons on a run summary; MCP servers count one each.
export const runIcons = (calls: ReadonlyArray<ToolCallInfo>): Array<ToolCallInfo> => {
  const seen = new Set<string>()
  const icons: Array<ToolCallInfo> = []
  for (const call of calls) {
    const key = call.server ? `mcp:${call.server.id}` : call.kind
    if (seen.has(key)) continue
    seen.add(key)
    icons.push(call)
  }
  return icons
}

export const prettyJson = (output: string): string => {
  const text = output.trim()
  if (!text.startsWith('{') && !text.startsWith('[')) return output
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return output
  }
}

export const exitCodeOf = (output: string): string | null => /exit code:?\s*(-?\d+)/i.exec(output)?.[1] ?? null

const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m

// A mid-turn message this big is usually a result the user asked for, not narration, so the work fold leaves it open.
export const isLargeMessage = (text: string): boolean =>
  text.length >= 600 || TABLE_RULE.test(text) || text.split('\n').filter((line) => line.trim() !== '').length >= 8

export type WorkPiece<T> = { kind: 'fold'; items: Array<T> } | { kind: 'open'; item: T }

export const splitWork = <T>(items: ReadonlyArray<T>, isOpen: (item: T) => boolean): Array<WorkPiece<T>> => {
  const pieces: Array<WorkPiece<T>> = []
  for (const item of items) {
    const last = pieces.at(-1)
    if (isOpen(item)) pieces.push({ kind: 'open', item })
    else if (last?.kind === 'fold') last.items.push(item)
    else pieces.push({ kind: 'fold', items: [item] })
  }
  return pieces
}
