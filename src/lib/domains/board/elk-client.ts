import { m } from '#lib/paraglide/messages.js'
import ELK from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import { elkLayout, type FlowOptions, type layoutScope } from './model/elk-layout'

// Load the worker only for an explicit layout. Nothing from a slide's HTML or notes goes to ELK.
export async function runLayout(
  scope: ReturnType<typeof layoutScope>,
  options: FlowOptions,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  const worker = new Worker(workerUrl)
  const engine = new ELK({ workerFactory: () => worker, algorithms: ['layered', 'sporeOverlap'] })
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      elkLayout(engine, scope, options),
      new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        worker.addEventListener('error', () => reject(Error(m.app_layout_load_failed())), {
          once: true
        })
        timeout = setTimeout(() => reject(Error(m.app_layout_timeout())), 20000)
      })
    ])
  } finally {
    clearTimeout(timeout)
    engine.terminateWorker()
  }
}
