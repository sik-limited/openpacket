type Subscribe = (send: (data: unknown) => void, close: () => void) => () => void

export function eventStream(signal: AbortSignal, subscribe: Subscribe, expires?: number) {
  let close = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      let ended = false
      let unsubscribe: (() => void) | undefined
      const expired = () => expires !== undefined && Date.now() >= expires
      const write = (line: string) => {
        if (expired()) return close()
        if (!ended) controller.enqueue(encoder.encode(line + '\n\n'))
      }
      const heartbeat = setInterval(() => write(': keepalive'), 20000)
      const deadline =
        expires === undefined ? undefined : setTimeout(() => close(), Math.max(0, expires - Date.now()))
      close = () => {
        if (ended) return
        ended = true
        clearInterval(heartbeat)
        clearTimeout(deadline)
        signal.removeEventListener('abort', close)
        unsubscribe?.()
        try {
          controller.close()
        } catch {
          /* Already cancelled. */
        }
      }
      if (signal.aborted || expired()) return close()
      signal.addEventListener('abort', close, { once: true })
      try {
        unsubscribe = subscribe(
          (data) => write('data: ' + (typeof data === 'string' ? data : JSON.stringify(data))),
          close
        )
        if (ended) unsubscribe()
      } catch (error) {
        close()
        throw error
      }
    },
    cancel() {
      close()
    }
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no'
    }
  })
}
