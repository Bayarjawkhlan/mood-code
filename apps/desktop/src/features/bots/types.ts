import type { BOT_SECTIONS, BOT_SOURCES, BOT_TEMPLATES } from './constants'

export type BotSource = (typeof BOT_SOURCES)[number]['id']

export type BotSection = (typeof BOT_SECTIONS)[number]['id']

export type BotTemplateId = (typeof BOT_TEMPLATES)[number]['id']

export type BotProjectPick = { project: { id: string; name: string; path: string } } | { refusal: string }
