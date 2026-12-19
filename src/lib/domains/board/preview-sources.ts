import { ThumbnailSources } from './thumbnail-sources'
import { SvelteMap } from 'svelte/reactivity'
import { api, fetchAsset } from '../../client'
import { previewAssets, dataUrl, scriptFree, type EditorMedia } from '../library/preview-assets'
import type { Card, Slide } from '../../types'

export type PresentationSlide = Slide & EditorMedia & Card & { presentationRevision: number }
export type PreviewRequest = { key: string; pageId: string; revision: number }

export function previewRequest(card: Card, projectRevision: number): PreviewRequest {
  const revision = card.previewRevision ?? projectRevision
  return { key: `${card.id}:${card.version}:${card.previewKey ?? ''}:${revision}`, pageId: card.id, revision }
}

type Pending<T> = { controller: AbortController; result: Promise<T>; consumers: number }

// Hashes are immutable within a project. Keep media independently of slide revisions.
class PreviewCache<T> {
  private cache = new Map<string, { value: T; bytes: number }>()
  private pending = new Map<string, Pending<T>>()
  private bytes = 0

  constructor(
    private capacity: number,
    private limit: number,
    private size: (value: T) => number
  ) {}

  async load(key: string, signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    const cached = this.cache.get(key)
    if (cached) {
      this.cache.delete(key)
      this.cache.set(key, cached)
      return cached.value
    }
    let pending = this.pending.get(key)
    if (!pending) {
      const controller = new AbortController()
      const result = read(controller.signal)
        .then((value) => {
          controller.signal.throwIfAborted()
          const bytes = this.size(value)
          if (bytes <= this.capacity) {
            this.cache.set(key, { value, bytes })
            this.bytes += bytes
            while (this.bytes > this.capacity || this.cache.size > this.limit) {
              const [oldest, entry] = this.cache.entries().next().value!
              this.cache.delete(oldest)
              this.bytes -= entry.bytes
            }
          }
          return value
        })
        .finally(() => {
          if (this.pending.get(key)?.controller === controller) this.pending.delete(key)
        })
      pending = { controller, result, consumers: 0 }
      this.pending.set(key, pending)
    }
    const request = pending
    request.consumers++
    // A selection change or a pan can release one consumer while the other still needs the source.
    const release = () => {
      request.consumers--
      if (request.consumers === 0 && this.pending.get(key) === request) {
        this.pending.delete(key)
        request.controller.abort()
      }
    }
    signal.addEventListener('abort', release, { once: true })
    try {
      const slide = await request.result
      signal.throwIfAborted()
      return slide
    } finally {
      signal.removeEventListener('abort', release)
      if (!signal.aborted) release()
    }
  }

  clear() {
    for (const { controller } of this.pending.values()) controller.abort()
    this.pending.clear()
    this.cache.clear()
    this.bytes = 0
  }
}

export class PreviewSources {
  readonly thumbnails = new ThumbnailSources()
  readonly active = new SvelteMap<string, PresentationSlide>()
  private visible = new Map<string, AbortController>()
  private slides = new PreviewCache<PresentationSlide>(
    24 * 1024 * 1024,
    12,
    (slide) => 2 * (slide.html.length + slide.css.length + slide.js.length + slide.notes.length)
  )
  private assets = new PreviewCache<Blob>(16 * 1024 * 1024, 64, (file) => file.size)
  private urls = new PreviewCache<string>(16 * 1024 * 1024, 64, (url) => 2 * url.length)

  constructor(private projectId: string) {}

  async load(
    { key, pageId, revision }: PreviewRequest,
    signal: AbortSignal,
    forEditor = false
  ): Promise<PresentationSlide> {
    signal.throwIfAborted()
    const active = this.active.get(key)
    if (active && (!forEditor || !scriptFree(active))) return active
    const projectId = this.projectId
    const slide = await this.slides.load(key, signal, (slideSignal) =>
      api<PresentationSlide>('get_presentation_page', { projectId, pageId, revision }, false, slideSignal)
    )
    const file = (hash: string, consumer: AbortSignal) =>
      this.assets.load(hash, consumer, (assetSignal) => fetchAsset(projectId, hash, assetSignal))
    if (forEditor && scriptFree(slide)) return previewAssets(slide, signal, (hash) => file(hash, signal))
    return previewAssets(slide, signal, (hash) =>
      this.urls.load(hash, signal, async (urlSignal) => dataUrl(await file(hash, urlSignal), urlSignal))
    )
  }

  updateVisible(requests: PreviewRequest[]) {
    const keys = new Set(requests.map(({ key }) => key))
    for (const [key, controller] of this.visible) {
      if (keys.has(key)) continue
      controller.abort()
      this.visible.delete(key)
      this.active.delete(key)
    }
    for (const request of requests) {
      if (this.visible.has(request.key)) continue
      const controller = new AbortController()
      this.visible.set(request.key, controller)
      void this.load(request, controller.signal).then(
        (slide) => {
          if (!controller.signal.aborted) this.active.set(request.key, slide)
        },
        () => {} // Keep the thumbnail for this visit if the live source cannot be loaded.
      )
    }
  }

  clear() {
    this.updateVisible([])
    this.thumbnails.clear()
    this.slides.clear()
    this.assets.clear()
    this.urls.clear()
  }
}
