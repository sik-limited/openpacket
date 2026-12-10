import { m } from '#lib/paraglide/messages.js'
/** A thumbnail's decoded RGBA bytes must be reserved before starting its loader. */
type Job<T> = {
  key: string
  reserve: number
  generation: number
  controller: AbortController
  loader: (signal: AbortSignal) => Promise<{ value: T; bytes: number }>
  resolve: (value: T) => void
  reject: (error: Error) => void
  promise: Promise<T>
}
export class ThumbnailCache<T> {
  private entries = new Map<string, { value: T; bytes: number }>()
  private pending = new Map<string, Job<T>>()
  private running = new Set<Job<T>>()
  private queue: Job<T>[] = []
  private size = 0
  private reservations = 0
  private visible = new Set<string>()
  private generation = 0
  readonly maxBytes: number
  readonly maxConcurrent: number
  private dispose?: (value: T) => void
  constructor(maxBytes: number, maxConcurrent: number, dispose?: (value: T) => void) {
    this.maxBytes = maxBytes
    this.maxConcurrent = maxConcurrent
    this.dispose = dispose
    if (
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 0 ||
      !Number.isInteger(maxConcurrent) ||
      maxConcurrent < 1
    )
      throw Error(m.app_cache_limit())
  }
  get bytes() {
    return this.size
  }
  get reservedBytes() {
    return this.reservations
  }
  get allocatedBytes() {
    return this.size + this.reservations
  }
  get inFlight() {
    return this.running.size
  }
  setVisible(ids: Iterable<string>) {
    this.visible = new Set(ids)
  }
  get(key: string): T | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }
  load(
    key: string,
    loader: (signal: AbortSignal) => Promise<{ value: T; bytes: number }>,
    reserve = this.maxBytes
  ): Promise<T> {
    const cached = this.get(key)
    if (cached !== undefined) return Promise.resolve(cached)
    const existing = this.pending.get(key)
    if (existing) return existing.promise
    if (!Number.isSafeInteger(reserve) || reserve < 1 || reserve > this.maxBytes)
      return Promise.reject(Error(m.app_cache_reservation()))
    let resolve!: (value: T) => void, reject!: (error: Error) => void
    const promise = new Promise<T>((ok, fail) => {
      resolve = ok
      reject = fail
    })
    const job: Job<T> = {
      key,
      reserve,
      generation: this.generation,
      controller: new AbortController(),
      loader,
      resolve,
      reject,
      promise
    }
    this.pending.set(key, job)
    this.queue.push(job)
    this.drain()
    return promise
  }
  private evictOne() {
    const key =
      [...this.entries.keys()].find((id) => !this.visible.has(id)) ?? this.entries.keys().next().value
    if (key === undefined) return false
    const old = this.entries.get(key)!
    this.entries.delete(key)
    this.size -= old.bytes
    this.dispose?.(old.value)
    return true
  }
  private drain() {
    while (this.running.size < this.maxConcurrent && this.queue.length) {
      const job = this.queue[0]
      while (this.size + this.reservations + job.reserve > this.maxBytes && this.evictOne()) {}
      if (this.size + this.reservations + job.reserve > this.maxBytes) return
      this.queue.shift()
      this.running.add(job)
      this.reservations += job.reserve
      Promise.resolve()
        .then(() => job.loader(job.controller.signal))
        .then(({ value, bytes }) => {
          if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > job.reserve) {
            this.dispose?.(value)
            throw Error(m.app_image_overflow())
          }
          if (job.generation !== this.generation || job.controller.signal.aborted) {
            this.dispose?.(value)
            throw Error(m.app_cache_cancelled())
          }
          this.reservations -= job.reserve
          job.reserve = 0
          this.entries.set(job.key, { value, bytes })
          this.size += bytes
          job.resolve(value)
        })
        .catch((error) => job.reject(error instanceof Error ? error : Error(String(error))))
        .finally(() => {
          this.running.delete(job)
          this.reservations -= job.reserve
          if (this.pending.get(job.key) === job) this.pending.delete(job.key)
          this.drain()
        })
    }
  }
  // Prune in one pass when a zoom or pan retires hundreds of queued thumbnails.
  cancelHidden() {
    if (!this.pending.size) return
    this.queue = this.queue.filter((job) => {
      if (this.visible.has(job.key)) return true
      job.controller.abort()
      job.reject(Error(m.app_cache_cancelled()))
      this.pending.delete(job.key)
      return false
    })
    for (const job of this.running) {
      if (!this.visible.has(job.key) && !job.controller.signal.aborted) this.cancel(job.key)
    }
  }
  cancel(key: string) {
    const job = this.pending.get(key)
    if (!job) return
    job.controller.abort()
    job.reject(Error(m.app_cache_cancelled()))
    this.pending.delete(key)
    if (!this.running.has(job)) {
      this.queue = this.queue.filter((item) => item !== job)
      this.drain()
    }
  }
  clear() {
    this.generation++
    for (const entry of this.entries.values()) this.dispose?.(entry.value)
    this.entries.clear()
    this.size = 0
    for (const job of this.queue) {
      job.controller.abort()
      job.reject(Error(m.app_cache_cancelled()))
      if (this.pending.get(job.key) === job) this.pending.delete(job.key)
    }
    this.queue = []
    // An active loader retains its reservation until it actually settles, even if it ignores abort.
    for (const job of this.running) {
      job.controller.abort()
      job.reject(Error(m.app_cache_cancelled()))
      if (this.pending.get(job.key) === job) this.pending.delete(job.key)
    }
  }
}

/** Read dimensions from a JPEG SOF marker before a browser decoder sees its bytes. */
export function jpegDimensions(data: Uint8Array) {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) throw Error(m.app_thumbnail_format())
  let i = 2
  while (i < data.length) {
    if (data[i++] !== 0xff) throw Error(m.app_jpeg_header())
    while (i < data.length && data[i] === 0xff) i++
    const marker = data[i++]
    if (marker === 0xda || marker === 0xd9) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (i + 2 > data.length) break
    const length = (data[i] << 8) | data[i + 1]
    if (length < 2 || i + length > data.length) throw Error(m.app_jpeg_truncated())
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (length < 7) throw Error(m.app_thumbnail_read_size())
      const height = (data[i + 3] << 8) | data[i + 4],
        width = (data[i + 5] << 8) | data[i + 6]
      if (!width || !height) throw Error(m.app_thumbnail_invalid_size())
      return { width, height }
    }
    i += length
  }
  throw Error(m.app_thumbnail_read_size())
}
