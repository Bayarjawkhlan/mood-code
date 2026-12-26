import { MAX_REQUEST_ID_CHARS } from '@mood-code/protocol'
import type { Command, Outcome } from '@mood-code/protocol'
import { ANSWERS_KEPT, ANSWERS_KEPT_MS } from './constants'
import { fingerprintOf } from './fingerprint'
import { failure } from './lookup'

type Kept = { at: number; content: Promise<string>; answer: Promise<Outcome>; isRunning: boolean }

const kept = new Map<string, Map<string, Kept>>()

export const forgetAnswers = () => kept.clear()

const dropOld = (now: number) => {
  for (const [deviceId, own] of kept) {
    const done = [...own].filter(([, { isRunning }]) => !isRunning)
    done.forEach(([id, { at }], index) => {
      if (now - at > ANSWERS_KEPT_MS || index < done.length - ANSWERS_KEPT) own.delete(id)
    })
    if (own.size === 0) kept.delete(deviceId)
  }
}

type Asked = Command & { requestId?: string }

// A phone that got no answer sends the same request again. It gets the first answer, also one that is still being made.
export const answerOnce = async (command: Asked, deviceId: string, run: () => Promise<Outcome>): Promise<Outcome> => {
  const { requestId } = command
  if (requestId === undefined) return run()
  if (requestId === '' || requestId.length > MAX_REQUEST_ID_CHARS) {
    return failure('badRequest', 'That request has no usable id.')
  }
  const now = Date.now()
  dropOld(now)
  const own = kept.get(deviceId) ?? new Map<string, Kept>()
  kept.set(deviceId, own)
  const content = fingerprintOf(JSON.stringify(command))
  const known = own.get(requestId)
  if (known) {
    return (await known.content) === (await content)
      ? known.answer
      : failure('badRequest', 'That request id belongs to something else.')
  }
  const entry: Kept = { at: now, content, answer: run(), isRunning: true }
  own.set(requestId, entry)
  try {
    return await entry.answer
  } finally {
    entry.at = Date.now()
    entry.isRunning = false
  }
}
