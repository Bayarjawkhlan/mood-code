import type { ErrorCode, HsError, ProtocolError } from '../index.ts'

export type HandshakeFailure =
  'tooLarge' | 'malformed' | 'unexpectedFrame' | 'rejected' | 'modeMismatch' | 'weakKey' | 'refused' | 'timeout'

export class HandshakeError extends Error {
  readonly failure: HandshakeFailure
  readonly refusal: HsError | null

  constructor(failure: HandshakeFailure, message: string, refusal: HsError | null = null) {
    super(message)
    this.name = 'HandshakeError'
    this.failure = failure
    this.refusal = refusal
  }
}

export class CipherError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CipherError'
  }
}

export class RequestError extends Error {
  readonly error: ProtocolError

  constructor(error: ProtocolError) {
    super(error.message)
    this.name = 'RequestError'
    this.error = error
  }

  get code(): ErrorCode {
    return this.error.code
  }
}

export class ConnectionClosedError extends Error {
  readonly code: number
  readonly reason: string

  constructor(code: number, reason: string) {
    super(`connection closed (${code}${reason ? `: ${reason}` : ''})`)
    this.name = 'ConnectionClosedError'
    this.code = code
    this.reason = reason
  }
}
