import type { MessageDescriptor } from '@lingui/core'
import type { PluginBot } from '@/features/user-plugins/contributions'
import type { BotTemplate, TemplateCategory } from '../types'
import { CODING } from './coding'
import { BOT_NAMES, TEMPLATE_CATEGORIES } from './constants'
import { OPS } from './ops'
import { PERSONAL } from './personal'
import { PLANNING } from './planning'
import { RELEASES } from './releases'
import { SUPPORT } from './support'

export const BOT_TEMPLATES: ReadonlyArray<BotTemplate> = [
  ...CODING,
  ...RELEASES,
  ...SUPPORT,
  ...PLANNING,
  ...OPS,
  ...PERSONAL
]

type Read = (text: MessageDescriptor) => string

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

const WORDS = /[\s,]+/

const wordsOf = (query: string) =>
  fold(query)
    .split(WORDS)
    .filter((word) => word !== '')

const NAME_SCORE = 4
const LINE_SCORE = 2

const scoreOf = (template: BotTemplate, words: ReadonlyArray<string>, read: Read) => {
  const label = TEMPLATE_CATEGORIES.find((category) => category.id === template.category)?.label
  const text = (parts: ReadonlyArray<MessageDescriptor | undefined>) =>
    fold(parts.flatMap((part) => (part ? [read(part)] : [])).join(' '))
  const name = text([template.name])
  const line = text([template.line])
  const rest = [
    text([template.does, template.watches, template.firstChat, label]),
    ...template.connectors,
    ...(template.alsoUses ?? []),
    ...template.skills
  ].join(' ')
  let score = 0
  for (const word of words) {
    if (name.includes(word)) score += NAME_SCORE
    else if (line.includes(word)) score += LINE_SCORE
    else if (rest.includes(word)) score += 1
    else return 0
  }
  return score
}

// Every word has to match; the best match comes first inside each category. `read` gives a text in the shown language
// and in English, so both find it.
export const searchTemplates = (
  templates: ReadonlyArray<BotTemplate>,
  query: string,
  category: TemplateCategory | null,
  read: Read
) => {
  const words = wordsOf(query)
  const inCategory = templates.filter((template) => category === null || template.category === category)
  if (words.length === 0) return inCategory
  const scored = inCategory
    .map((template) => ({ template, score: scoreOf(template, words, read) }))
    .filter((item) => item.score > 0)
  return TEMPLATE_CATEGORIES.flatMap(({ id }) =>
    scored
      .filter((item) => item.template.category === id)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.template)
  )
}

export const searchPluginBots = <Item extends PluginBot>(items: ReadonlyArray<Item>, query: string) => {
  const words = wordsOf(query)
  return items.filter(({ pluginName, template }) => {
    const text = fold(`${template.title} ${template.description} ${pluginName}`)
    return words.every((word) => text.includes(word))
  })
}

// A name no bot has yet. `start` varies it between templates.
export const freeBotName = (taken: ReadonlyArray<string>, start: number) => {
  const used = new Set(taken.map((name) => name.trim().toLowerCase()))
  const names = BOT_NAMES.map((_, index) => BOT_NAMES[(start + index) % BOT_NAMES.length] ?? BOT_NAMES[0])
  const free = names.find((name) => !used.has(name.toLowerCase()))
  if (free) return free
  const [first] = names
  let number = 2
  while (used.has(`${first} ${number}`.toLowerCase())) number += 1
  return `${first} ${number}`
}
