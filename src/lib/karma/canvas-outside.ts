import { getContext, setContext } from 'svelte'

// The focused board surrounds the slide being edited. A press on that margin
// reaches the canvas editor inside the slide preview through this context.
type Listener = () => void
type Subscribe = (listener: Listener) => () => void
const key = Symbol('canvas-outside-press')

/** Call during the board's initialisation; returns the function that notifies the editor. */
export function provideOutsidePress() {
  const listeners = new Set<Listener>()
  setContext<Subscribe>(key, (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  })
  return () => {
    for (const listener of listeners) listener()
  }
}

/** Call during the editor's initialisation. Undefined outside a board, e.g. in other previews. */
export function outsidePress() {
  return getContext<Subscribe | undefined>(key)
}
