import type { Envelope } from '../index.ts'

export class EnvelopeError extends Error {
  constructor(message: string) {
    super(`malformed envelope: ${message}`)
    this.name = 'EnvelopeError'
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function malformed(message: string): never {
  throw new EnvelopeError(message)
}

function requireTyped(value: unknown, name: string): void {
  if (!isRecord(value) || typeof value.type !== 'string') malformed(`${name} must be an object with a string type`)
}

function requireError(value: unknown): void {
  if (
    !isRecord(value) ||
    typeof value.code !== 'string' ||
    typeof value.message !== 'string' ||
    typeof value.retryable !== 'boolean'
  )
    malformed('error must have a string code and message and a boolean retryable')
}

// Checks the envelope shape and kinds only; the fields of each command, result and event are trusted as typed.
export function parseEnvelope(text: string): Envelope {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    malformed('not JSON')
  }
  if (!isRecord(value)) malformed('not an object')
  if (typeof value.protocolVersion !== 'number') malformed('protocolVersion must be a number')
  switch (value.kind) {
    case 'request':
      if (typeof value.id !== 'string') malformed('id must be a string')
      requireTyped(value.command, 'command')
      break
    case 'reply': {
      if (typeof value.id !== 'string') malformed('id must be a string')
      const outcome = value.outcome
      if (!isRecord(outcome)) malformed('outcome must be an object')
      if (outcome.status === 'ok') requireTyped(outcome.result, 'result')
      else if (outcome.status === 'error') requireError(outcome.error)
      else malformed('outcome status must be ok or error')
      break
    }
    case 'event':
      requireTyped(value.event, 'event')
      break
    default:
      malformed('kind must be request, reply or event')
  }
  return value as Envelope
}
