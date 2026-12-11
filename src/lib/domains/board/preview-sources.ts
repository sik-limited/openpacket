import { SvelteMap } from 'svelte/reactivity'
import { api } from '../../client'
import { previewAssets } from '../library/preview-assets'
import type { Card, Slide } from '../../types'

export type PresentationSlide = Slide & Card & { presentationRevision: number }
export type PreviewRequest = { key: string; pageId: string; revision: number }

export function previewRequest(card: Card, projectRevision: number): PreviewRequest {
  const revision = card.previewRevision ?? projectRevision
  return { key: `${card.id}:${card.version}:${card.previewKey ?? ''}:${revision}`, pageId: card.id, revision }
}

type PendingPreview = {
  controller: AbortController
  result: Promise<PresentationSlide>
  consumers: number
}

const maxCacheBytes = 24 * 1024 * 1024

export class PreviewSources {
  readonly active = new SvelteMap<string, PresentationSlide>()
  private cache = new Map<string, { slide: PresentationSlide; bytes: number }>()
  private pending = new Map<string, PendingPreview>()
  private visible = new Map<string, AbortController>()
  private bytes = 0

  constructor(private projectId: string) {}

  async load({ key, pageId, revision }: PreviewRequest, signal: AbortSignal): Promise<PresentationSlide> {
    signal.throwIfAborted()
    const cached = this.cache.get(key)
    if (cached) {
      this.cache.delete(key)
      this.cache.set(key, cached)
      return cached.slide
    }
    const active = this.active.get(key)
    if (active) return active

    let pending = this.pending.get(key)
    if (!pending) {
      const controller = new AbortController()
      const projectId = this.projectId
      const result = api<PresentationSlide>('get_presentation_page', { projectId, pageId, revision }, false, controller.signal)
        .then((slide) => previewAssets(projectId, slide, controller.signal))
        .then((slide) => {
          controller.signal.throwIfAborted()
          this.remember(key, slide)
          return slide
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

  private remember(key: string, slide: PresentationSlide) {
    const bytes = 2 * (slide.html.length + slide.css.length + slide.js.length + slide.notes.length)
    if (bytes > maxCacheBytes) return
    this.cache.set(key, { slide, bytes })
    this.bytes += bytes
    while (this.bytes > maxCacheBytes || this.cache.size > 12) {
      const [oldest, entry] = this.cache.entries().next().value!
      this.cache.delete(oldest)
      this.bytes -= entry.bytes
    }
  }

  clear() {
    this.updateVisible([])
    for (const { controller } of this.pending.values()) controller.abort()
    this.pending.clear()
    this.cache.clear()
    this.bytes = 0
  }
}
