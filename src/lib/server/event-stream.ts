type Subscribe = (send: (data: unknown) => void, close: () => void) => () => void

export function eventStream(signal: AbortSignal, subscribe: Subscribe) {
  let close = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      let ended = false
      let unsubscribe: (() => void) | undefined
      const write = (line: string) => {
        if (!ended) controller.enqueue(encoder.encode(line + '\n\n'))
      }
      const heartbeat = setInterval(() => write(': keepalive'), 20000)
      close = () => {
        if (ended) return
        ended = true
        clearInterval(heartbeat)
        signal.removeEventListener('abort', close)
        unsubscribe?.()
        try {
          controller.close()
        } catch {
          /* Already cancelled. */
        }
      }
      if (signal.aborted) return close()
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
