import { describe, expect, it, vi } from 'vitest'
import { inEnglish } from '@/lib/i18n'
import schemaText from '../../../../../examples/plugins/mood-plugin.schema.json?raw'
import hostCode from '../../../src-tauri/src/user_plugins/host/mod.rs?raw'
import { TOOL_ICONS } from './icons'
import { agentPrompt } from './prompt'
import { CONTRIBUTIONS, EXAMPLE_FILES, HOST_CALLS, ICON_NAMES, MANIFEST_FIELDS, PERMISSIONS } from './reference'
import type { FieldDoc } from './reference'

// `lib/i18n` sets the page's language when it loads.
vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))

type Schema = { properties?: Record<string, Schema>; items?: Schema; enum?: Array<string>; required?: Array<string> }

const schema = JSON.parse(schemaText) as Schema
const contributes = schema.properties?.contributes?.properties ?? {}

const itemKeysOf = (key: string) => schema.properties?.[key]?.items?.properties ?? {}

const namesOf = (fields: ReadonlyArray<FieldDoc>) => fields.map(({ name }) => name).toSorted()
const requiredOf = (fields: ReadonlyArray<FieldDoc>) => namesOf(fields.filter(({ isRequired }) => isRequired))

describe('the reference', () => {
  it('names every key of the manifest', () => {
    expect(namesOf(MANIFEST_FIELDS)).toEqual(Object.keys(schema.properties ?? {}).toSorted())
    expect(requiredOf(MANIFEST_FIELDS)).toEqual(schema.required?.toSorted())
  })

  it('names every contribution and its keys, with an example that uses only those', () => {
    expect(CONTRIBUTIONS.map(({ key }) => key).toSorted()).toEqual(Object.keys(contributes).toSorted())
    for (const { key, fields, example } of CONTRIBUTIONS) {
      const item = contributes[key]?.items
      expect(namesOf(fields), key).toEqual(Object.keys(item?.properties ?? {}).toSorted())
      expect(requiredOf(fields), key).toEqual((item?.required ?? []).toSorted())
      const used = Object.keys(JSON.parse(example) as Record<string, unknown>)
      expect(namesOf(fields), key).toEqual(expect.arrayContaining(used))
      expect(used, key).toEqual(expect.arrayContaining(requiredOf(fields)))
    }
  })

  it('has the icons the app can draw and the permissions Rust knows', () => {
    expect(ICON_NAMES.toSorted()).toEqual(Object.keys(TOOL_ICONS).toSorted())
    expect(PERMISSIONS.map(({ name }) => name).toSorted()).toEqual(
      schema.properties?.permissions?.items?.enum?.toSorted()
    )
  })

  it('names every host call with the permission Rust asks for', () => {
    const table = hostCode.slice(hostCode.indexOf('pub const CALLS'), hostCode.indexOf('\n];'))
    const calls = [...table.matchAll(/"([\w.]+)",\s*Need::(\w+)(?:\(Permission::(\w+)\))?/g)]
    expect(calls).toHaveLength(23)
    const text = HOST_CALLS.map(({ signature }) => signature).join('\n')
    for (const [, name = '', need, permission] of calls) {
      const [group = '', method] = name.split('.')
      const doc = HOST_CALLS.find(({ signature }) =>
        group === 'storage' ? signature.startsWith('mood.storage') : signature.startsWith(`mood.${name}(`)
      )
      expect(doc, name).toBeDefined()
      if (group === 'storage') expect(text).toContain(`.${method ?? ''}(`)
      const words = permission
        ?.split(/(?=[A-Z])/)
        .join(':')
        .toLowerCase()
      const wanted = need === 'Nothing' ? null : (words ?? { fetch: 'network', run: 'programs' }[name])
      expect(doc?.permission, name).toBe(wanted)
    }
  })
})

describe('the prompt for an agent', () => {
  it('holds the whole reference, the example and the request', () => {
    const prompt = agentPrompt('Show the open issues', false, inEnglish)
    for (const { name } of MANIFEST_FIELDS) expect(prompt).toContain(`\`${name}\``)
    for (const { key, example } of CONTRIBUTIONS) {
      expect(prompt).toContain(`contributes.${key}`)
      expect(prompt).toContain(example)
    }
    for (const { signature } of HOST_CALLS) expect(prompt).toContain(signature)
    for (const { text } of EXAMPLE_FILES) expect(prompt).toContain(text.trimEnd())
    for (const text of ['`{file}` in an argument', '`{plugin}/path`', '`{ kind, css }`', '`{ "moodCode": ">=0.3.0" }`'])
      expect(prompt).toContain(text)
    expect(prompt).not.toContain('undefined')
    expect(prompt.trimEnd().endsWith('Show the open issues')).toBe(true)
  })

  it('tells what the last review of the rules asks for', () => {
    const prompt = agentPrompt('x', false, inEnglish)
    for (const text of ['allowStdin', 'every time and with the whole link', '`.husky`', '`mood-plugin.json`'])
      expect(prompt).toContain(text)
    const programs = itemKeysOf('programs')
    expect(Object.keys(programs).toSorted()).toEqual(['allowArgs', 'allowStdin', 'command', 'id'])
    const doc = MANIFEST_FIELDS.find(({ name }) => name === 'programs')
    for (const key of Object.keys(programs)) expect(doc?.type).toContain(key)
  })

  it('asks for the request when there is none, and mentions the template when there is one', () => {
    expect(agentPrompt(' ', false, inEnglish)).toContain('Ask me what the plugin should do')
    expect(agentPrompt('x', false, inEnglish)).not.toContain('made from a template')
    expect(agentPrompt('x', true, inEnglish)).toContain('made from a template')
  })
})
