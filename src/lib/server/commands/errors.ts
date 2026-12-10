import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { m } from '#lib/paraglide/messages.js'

export class OperationError extends Error {
  status: number
  details: unknown
  code?: string
  constructor(status: number, message: string, details?: unknown, code?: string) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

export class Conflict extends OperationError {
  constructor(message: string, currentRevision?: number) {
    super(409, message, currentRevision === undefined ? undefined : { currentRevision })
  }
}

const codes: Record<number, string> = {
  400: 'invalid_request',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  422: 'validation_failed',
  429: 'busy',
  500: 'operation_failed'
}

export function failure(error: unknown) {
  const status = error instanceof OperationError ? error.status : 400
  const message =
    error instanceof z.ZodError
      ? error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join(', ')
      : error instanceof Error
        ? error.message
        : m.app_unexpected_error()
  const code =
    (error instanceof OperationError ? error.code : undefined) ?? codes[status] ?? 'operation_failed'
  const details = error instanceof OperationError ? error.details : undefined
  return json(
    { ok: false, error: { code, message, details } },
    { status, headers: { 'Cache-Control': 'no-store' } }
  )
}
