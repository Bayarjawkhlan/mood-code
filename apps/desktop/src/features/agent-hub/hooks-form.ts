import type { HookFormat } from '@/lib/ipc'

type JsonObject = { [key: string]: unknown }

export type FormFormat = Exclude<HookFormat, 'hermes'>

export type HookLocator =
  | { format: 'claude'; event: string; group: number; index: number }
  | { format: 'cursor' | 'copilot'; event: string; index: number }
  | { format: 'antigravity'; name: string; event: string; index: number }

export type HookRow = {
  id: string
  event: string
  command: string
  timeout: number | null
  matcher: string | null
  locator: HookLocator
}

// Mood Code's own group in an Antigravity hooks.json, where every hook sits under a name the user chose.
const ANTIGRAVITY_GROUP = 'mood-code'

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asArray = (value: unknown): Array<unknown> => (Array.isArray(value) ? value : [])

const text = (value: unknown) => (typeof value === 'string' ? value : '')

const seconds = (value: unknown) => (typeof value === 'number' ? value : null)

const commandKey = (format: FormFormat) => (format === 'copilot' ? 'bash' : 'command')

const timeoutKey = (format: FormFormat) => (format === 'copilot' ? 'timeoutSec' : 'timeout')

export const isFormFormat = (format: HookFormat | null): format is FormFormat => format !== null && format !== 'hermes'

const parseDoc = (source: string): JsonObject | null => {
  if (source.trim() === '') return {}
  try {
    const doc: unknown = JSON.parse(source)
    return isObject(doc) ? doc : null
  } catch {
    return null
  }
}

const serialize = (doc: JsonObject, source: string) => {
  const out = JSON.stringify(doc, null, 2)
  return source.endsWith('\n') || source.trim() === '' ? `${out}\n` : out
}

const hooksMap = (doc: JsonObject) => (isObject(doc.hooks) ? doc.hooks : {})

const row = (locator: HookLocator, hook: unknown, matcher: string | null): HookRow => {
  const format = locator.format
  const entry = isObject(hook) ? hook : {}
  const id =
    locator.format === 'claude'
      ? `${locator.event}:${locator.group}:${locator.index}`
      : locator.format === 'antigravity'
        ? `${locator.name}:${locator.event}:${locator.index}`
        : `${locator.event}:${locator.index}`
  return {
    id,
    event: locator.event,
    command: text(entry[commandKey(format)]),
    timeout: seconds(entry[timeoutKey(format)]),
    matcher,
    locator
  }
}

export const parseHooks = (source: string, format: FormFormat): Array<HookRow> | null => {
  const doc = parseDoc(source)
  if (doc === null) return null
  const rows: Array<HookRow> = []
  switch (format) {
    case 'claude':
      for (const [event, groups] of Object.entries(hooksMap(doc))) {
        asArray(groups).forEach((group, groupIndex) => {
          const matcher = isObject(group) && typeof group.matcher === 'string' ? group.matcher : null
          const hooks = isObject(group) ? asArray(group.hooks) : []
          hooks.forEach((hook, index) => rows.push(row({ format, event, group: groupIndex, index }, hook, matcher)))
        })
      }
      return rows
    case 'cursor':
    case 'copilot':
      for (const [event, hooks] of Object.entries(hooksMap(doc))) {
        asArray(hooks).forEach((hook, index) => rows.push(row({ format, event, index }, hook, null)))
      }
      return rows
    case 'antigravity':
      for (const [name, named] of Object.entries(doc)) {
        if (!isObject(named)) continue
        for (const [event, hooks] of Object.entries(named)) {
          if (!Array.isArray(hooks)) continue
          hooks.forEach((hook, index) => {
            const matcher = isObject(hook) && typeof hook.matcher === 'string' ? hook.matcher : null
            rows.push(row({ format, name, event, index }, hook, matcher))
          })
        }
      }
      return rows
  }
}

const hookAt = (doc: JsonObject, locator: HookLocator): JsonObject | null => {
  switch (locator.format) {
    case 'claude': {
      const group = asArray(hooksMap(doc)[locator.event])[locator.group]
      const hook = isObject(group) ? asArray(group.hooks)[locator.index] : undefined
      return isObject(hook) ? hook : null
    }
    case 'cursor':
    case 'copilot': {
      const hook = asArray(hooksMap(doc)[locator.event])[locator.index]
      return isObject(hook) ? hook : null
    }
    case 'antigravity': {
      const named = doc[locator.name]
      const hook = isObject(named) ? asArray(named[locator.event])[locator.index] : undefined
      return isObject(hook) ? hook : null
    }
  }
}

export type HookPatch = { command?: string; timeout?: number | null }

export const updateHook = (source: string, locator: HookLocator, patch: HookPatch) => {
  const doc = parseDoc(source)
  const hook = doc ? hookAt(doc, locator) : null
  if (!doc || !hook) return source
  if (patch.command !== undefined) hook[commandKey(locator.format)] = patch.command
  if (patch.timeout !== undefined) {
    if (patch.timeout === null) delete hook[timeoutKey(locator.format)]
    else hook[timeoutKey(locator.format)] = patch.timeout
  }
  return serialize(doc, source)
}

const dropEmpty = (map: JsonObject, key: string) => {
  if (asArray(map[key]).length === 0) delete map[key]
}

// The removed entry is what `restoreHook` needs to put the same hook back.
export const removeHook = (source: string, locator: HookLocator): { text: string; entry: unknown } | null => {
  const doc = parseDoc(source)
  if (!doc || !hookAt(doc, locator)) return null
  switch (locator.format) {
    case 'claude': {
      const hooks = hooksMap(doc)
      const groups = asArray(hooks[locator.event])
      const group = groups[locator.group] as JsonObject
      const inner = asArray(group.hooks)
      const [hook] = inner.splice(locator.index, 1)
      const entry = { ...group, hooks: [hook] }
      if (inner.length === 0) groups.splice(locator.group, 1)
      dropEmpty(hooks, locator.event)
      return { text: serialize(doc, source), entry }
    }
    case 'cursor':
    case 'copilot': {
      const hooks = hooksMap(doc)
      const [hook] = asArray(hooks[locator.event]).splice(locator.index, 1)
      dropEmpty(hooks, locator.event)
      return { text: serialize(doc, source), entry: hook }
    }
    case 'antigravity': {
      const named = doc[locator.name] as JsonObject
      const [hook] = asArray(named[locator.event]).splice(locator.index, 1)
      dropEmpty(named, locator.event)
      return { text: serialize(doc, source), entry: { name: locator.name, hook } }
    }
  }
}

const hooksOf = (doc: JsonObject, format: FormFormat) => {
  if (format !== 'claude' && doc.version === undefined) doc.version = 1
  if (!isObject(doc.hooks)) doc.hooks = {}
  return doc.hooks as JsonObject
}

const pushTo = (map: JsonObject, key: string, value: unknown) => {
  const list = Array.isArray(map[key]) ? (map[key] as Array<unknown>) : []
  list.push(value)
  map[key] = list
}

export const restoreHook = (source: string, format: FormFormat, event: string, entry: unknown) => {
  const doc = parseDoc(source)
  if (!doc) return source
  if (format === 'antigravity') {
    const saved = isObject(entry) ? entry : {}
    const name = typeof saved.name === 'string' ? saved.name : ANTIGRAVITY_GROUP
    const named = isObject(doc[name]) ? doc[name] : { enabled: true }
    pushTo(named, event, saved.hook)
    doc[name] = named
  } else {
    pushTo(hooksOf(doc, format), event, entry)
  }
  return serialize(doc, source)
}

const newHookEntry = (format: FormFormat, command: string, timeout: number | null): unknown => {
  const limit = timeout === null ? {} : { [timeoutKey(format)]: timeout }
  switch (format) {
    case 'claude':
      return { hooks: [{ type: 'command', command, ...limit }] }
    case 'cursor':
      return { command, ...limit }
    case 'copilot':
      return { type: 'command', bash: command, ...limit }
    case 'antigravity':
      return { name: ANTIGRAVITY_GROUP, hook: { type: 'command', command, ...limit } }
  }
}

export const addHook = (source: string, format: FormFormat, event: string, command: string, timeout: number | null) =>
  restoreHook(source, format, event, newHookEntry(format, command, timeout))

export const sharedScripts = (rows: ReadonlyArray<HookRow>) => {
  const names = new Set<string>()
  for (const hook of rows) {
    const match = /([\w.-]+\.(?:sh|py|js|ts|mjs|rb))\b/.exec(hook.command)
    if (match?.[1]) names.add(match[1])
  }
  return [...names]
}

export const offCommand = (format: FormFormat, entry: unknown) => {
  const saved = isObject(entry) ? entry : {}
  switch (format) {
    case 'claude':
      return text(asArray(saved.hooks).map((hook) => (isObject(hook) ? hook.command : ''))[0])
    case 'cursor':
      return text(saved.command)
    case 'copilot':
      return text(saved.bash)
    case 'antigravity':
      return isObject(saved.hook) ? text(saved.hook.command) : ''
  }
}
