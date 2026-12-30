type Failure = { code: string; message: string; details?: unknown }

export class CommandError extends Error {
  readonly failure: Failure
  readonly status?: number

  constructor(failure: Failure, status?: number) {
    super(failure.message)
    this.failure = failure
    this.status = status
  }

  get code() {
    return this.failure.code
  }

  get details() {
    return this.failure.details
  }
}

function failureFrom(body: unknown): Failure | undefined {
  if (!body || typeof body !== 'object' || !('error' in body)) return
  const error = body.error
  if (!error || typeof error !== 'object' || !('code' in error) || !('message' in error)) return
  const { code, message } = error
  if (typeof code !== 'string' || typeof message !== 'string') return
  return { code, message, ...('details' in error ? { details: error.details } : {}) }
}

export async function httpError(response: Response, fallback: string) {
  const failure = failureFrom(await response.json().catch(() => null))
  return new CommandError(failure ?? { code: 'http_error', message: fallback }, response.status)
}

// A transport success alone cannot confirm an edit. Never silently return undefined or replay the write.
export async function commandData<T>(response: Response): Promise<T> {
  const body = await response.json().catch((error) => {
    if (!(error instanceof SyntaxError)) throw error
    return null
  })
  if (body?.ok === true && body.data !== null && typeof body.data === 'object') return body.data
  throw new CommandError(
    (body?.ok === false && failureFrom(body)) || {
      code: 'invalid_response',
      message: 'Invalid command response. Check the current state before retrying a change.'
    }
  )
}
