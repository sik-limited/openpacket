export type Progress = { stage: string; completed: number; total: number }

export function exportFraction({ stage, completed, total }: Progress, fitting: boolean) {
  const fraction = total ? Math.min(completed / total, 1) : 0
  if (stage === 'rendering') return 0.04 + (fitting ? 0.65 : 0.86) * fraction
  if (stage === 'adjusting') return 0.7 + 0.2 * fraction
  return { assembling: 0.92, verifying: 0.95, preparing_file: 0.97, downloading: 0.99 }[stage] ?? 0.02
}

export function waitForPoll(ms: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}

// Only retry reads against an existing handle. Starting or archiving twice
// could produce two independent files or submissions.
export async function retryRead<T>(
  read: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  timeout: number
) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      return await read(AbortSignal.any([signal, AbortSignal.timeout(timeout)]))
    } catch (error) {
      signal.throwIfAborted()
      const status = error instanceof Error && 'status' in error ? error.status : undefined
      const transient =
        error instanceof TypeError ||
        (error instanceof Error && error.name === 'TimeoutError') ||
        status === 408 ||
        status === 429 ||
        (typeof status === 'number' && status >= 500)
      if (!transient || attempt >= 3) throw error
      await waitForPoll(250 * 2 ** attempt, signal)
    }
  }
}
