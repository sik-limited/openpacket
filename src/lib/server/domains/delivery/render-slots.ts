// Alternate under contention so the editor stays usable and neither queue
// starves. Hand the released slot directly to the next waiter.
export class RenderSlots {
  private used = 0
  private preferPreview = true
  private previews = new Set<() => void>()
  private exports = new Set<() => void>()
  private limit: number

  constructor(limit: number) {
    this.limit = limit
  }
  get idle() {
    return !this.used
  }
  async acquire(preview: boolean, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (this.used < this.limit) {
      this.used++
      return
    }
    const queue = preview ? this.previews : this.exports
    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        signal?.removeEventListener('abort', abort)
        resolve()
      }
      const abort = () => {
        queue.delete(grant)
        reject(signal?.reason)
      }
      queue.add(grant)
      signal?.addEventListener('abort', abort, { once: true })
    })
  }
  release() {
    const preview = this.previews.size && (this.preferPreview || !this.exports.size)
    const queue = preview ? this.previews : this.exports
    const grant = queue.values().next().value
    if (!grant) {
      this.used--
      return
    }
    this.preferPreview = !preview
    queue.delete(grant)
    grant()
  }
}
