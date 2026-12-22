import type { MessageDescriptor } from '@lingui/core'
import {
  CHECKLIST,
  CONTRIBUTIONS,
  EXAMPLE_FILES,
  HOST_CALLS,
  ICON_NAMES,
  LIMITS,
  MANIFEST_FIELDS,
  PERMISSIONS,
  STEPS
} from './reference'
import type { FieldDoc } from './reference'

type Say = (message: MessageDescriptor) => string

const fieldLine = (field: FieldDoc, say: Say) =>
  `- \`${field.name}\` (${field.type}${field.isRequired ? ', required' : ''}): ${say(field.about)}`

const bullets = (lines: ReadonlyArray<string>) => lines.map((line) => `- ${line}`).join('\n')

const HAS_TEMPLATE =
  'The folder you are in already holds a working plugin made from a template. Keep its `id` and change the rest.'

const NO_REQUEST = 'Ask me what the plugin should do before you write anything.'

// Always English and complete on its own: the agent that reads it may never have seen Mood Code.
export const agentPrompt = (request: string, isTemplate: boolean, say: Say) => {
  const contributions = CONTRIBUTIONS.map(({ key, about, fields, example, notes = [] }) =>
    [
      `### contributes.${key}`,
      '',
      say(about),
      '',
      ...fields.map((field) => fieldLine(field, say)),
      ...notes.map((note) => `- ${say(note)}`),
      '',
      '```json',
      example,
      '```'
    ].join('\n')
  )
  const calls = HOST_CALLS.map(({ signature, permission, about }) => {
    const needs =
      permission === null
        ? 'no permission'
        : permission === 'network' || permission === 'programs'
          ? `listed in \`${permission}\``
          : `permission \`${permission}\``
    return `- \`${signature}\` (${needs}): ${say(about)}`
  })
  return [
    '# Build a plugin for Mood Code',
    '',
    'Mood Code is a desktop app that holds coding agents, a code editor and a terminal in one window. A plugin is a',
    'folder with a `mood-plugin.json` file. Write a complete, working plugin for the request at the end. Everything you',
    'need is here; do not look for other documentation and do not invent keys or calls.',
    '',
    '## How it works',
    '',
    STEPS.map((step, index) => `${index + 1}. ${say(step)}`).join('\n'),
    '',
    '## mood-plugin.json',
    '',
    MANIFEST_FIELDS.map((field) => fieldLine(field, say)).join('\n'),
    '',
    contributions.join('\n\n'),
    '',
    `Icon names for tools: ${ICON_NAMES.join(', ')}.`,
    '',
    '## Permissions',
    '',
    PERMISSIONS.map(({ name, about }) => `- \`${name}\`: ${say(about)}`).join('\n'),
    '',
    '## What a tool can call',
    '',
    'Mood Code puts `window.mood` in the page before your scripts run. There is nothing to import.',
    '',
    calls.join('\n'),
    '',
    '## Rules and limits',
    '',
    bullets(LIMITS.map(say)),
    '',
    '## A full example',
    '',
    EXAMPLE_FILES.map(({ path, language, text }) => `${path}\n\n\`\`\`${language}\n${text.trimEnd()}\n\`\`\``).join(
      '\n\n'
    ),
    '',
    '## Before you finish, check that',
    '',
    bullets(CHECKLIST.map(say)),
    '',
    '## The request',
    '',
    ...(isTemplate ? [HAS_TEMPLATE, ''] : []),
    request.trim() === '' ? NO_REQUEST : request.trim(),
    ''
  ].join('\n')
}
