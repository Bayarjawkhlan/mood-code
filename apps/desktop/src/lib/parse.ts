import type { ToolItem, TurnRecord } from '@/features/workspace/types'
import type { ToolEdit } from './ipc'

export type Json = Record<string, unknown>

export const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const stringOr = <T>(value: unknown, fallback: T) => (typeof value === 'string' ? value : fallback)
export const numberOr = <T>(value: unknown, fallback: T) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
export const oneOf = <T extends string, F>(value: unknown, options: ReadonlyArray<T>, fallback: F): T | F =>
  options.includes(value as T) ? (value as T) : fallback

export const parseList = <T>(raw: unknown, parse: (item: unknown) => T | null) =>
  Array.isArray(raw) ? raw.map(parse).filter((item): item is T => item !== null) : []

const parseToolEdit = (raw: unknown): ToolEdit | null => {
  if (!isRecord(raw) || typeof raw.path !== 'string') return null
  return { path: raw.path, oldText: stringOr(raw.oldText, null), newText: stringOr(raw.newText, null) }
}

export const parseTurn = (raw: unknown): TurnRecord | null => {
  if (!isRecord(raw) || typeof raw.durationMs !== 'number') return null
  const status = oneOf(raw.status, ['done', 'failed', 'stopped'], null)
  if (!status) return null
  const tokens = numberOr(raw.tokens, null)
  return {
    durationMs: raw.durationMs,
    status,
    costUsd: numberOr(raw.costUsd, null),
    ...(tokens !== null && { tokens })
  }
}

const lineCount = (raw: unknown) => (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null)

export const parseEditFields = (raw: Json): Pick<ToolItem, 'edits' | 'added' | 'removed'> => {
  const added = lineCount(raw.added)
  const removed = lineCount(raw.removed)
  return {
    ...(Array.isArray(raw.edits) && { edits: parseList(raw.edits, parseToolEdit) }),
    ...(added !== null && { added }),
    ...(removed !== null && { removed })
  }
}

const ABSOLUTE_PATH = /^(?:\/|\\\\|[A-Za-z]:[\\/])/

// Rust sends native paths: `/x` on macOS and Linux, `C:\x` or `\\server\x` on Windows.
export const isAbsolutePath = (raw: unknown): raw is string => typeof raw === 'string' && ABSOLUTE_PATH.test(raw)
