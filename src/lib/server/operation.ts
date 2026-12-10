import { AsyncLocalStorage } from 'node:async_hooks'

type Operation = {
  signal: AbortSignal
  progress?: (stage: string, completed: number, total: number) => void
}
const operation = new AsyncLocalStorage<Operation>()
export function withOperation<T>(context: Operation, run: () => T) {
  return operation.run(context, run)
}
export function operationSignal() {
  return operation.getStore()?.signal
}
export function progress(stage: string, completed = 0, total = 1) {
  const context = operation.getStore()
  context?.signal.throwIfAborted()
  context?.progress?.(stage, completed, total)
}
