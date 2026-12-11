import { SvelteMap } from 'svelte/reactivity'
import { api } from '../../client'
import { previewAssets } from '../library/preview-assets'
import type { Card, Slide } from '../../types'

export type PresentationSlide = Slide & Card & { presentationRevision: number }
export type PreviewRequest = { key: string; pageId: string; revision: number }

const maxCacheBytes = 24 * 1024 * 1024

export class PreviewSources {
  readonly active = new SvelteMap<string, PresentationSlide>()
  private cache = new Map<string, { slide: PresentationSlide; bytes: number }>()
  private pending = new Map<string, AbortController>()
  private failed = new Set<string>()
  private bytes = 0

  update(
    projectId: string,
    requests: PreviewRequest[],
    selected: { pageId: string; slide?: PresentationSlide },
    redraw: () => void
  ) {
    const keys = new Set(requests.map(({ key }) => key))
    for (const key of this.active.keys()) if (!keys.has(key)) this.active.delete(key)
    for (const key of this.failed) if (!keys.has(key)) this.failed.delete(key)
    for (const [key, controller] of this.pending) {
      if (keys.has(key)) continue
      controller.abort()
      this.pending.delete(key)
    }

    for (const { key, pageId, revision } of requests) {
      if (this.active.has(key) || this.pending.has(key) || this.failed.has(key)) continue
      const cached = this.cache.get(key)
      if (cached) {
        this.cache.delete(key)
        this.cache.set(key, cached)
        this.active.set(key, cached.slide)
      } else if (pageId === selected.pageId) {
        if (selected.slide) this.remember(key, selected.slide)
      } else {
        const controller = new AbortController()
        this.pending.set(key, controller)
        void api<PresentationSlide>('get_presentation_page', { projectId, pageId, revision }, false, controller.signal)
          .then((slide) => previewAssets(projectId, slide, controller.signal))
          .then((slide) => {
            if (controller.signal.aborted) return
            this.remember(key, slide)
            redraw()
          })
          .catch(() => { if (!controller.signal.aborted) this.failed.add(key) })
          .finally(() => { if (this.pending.get(key) === controller) this.pending.delete(key) })
      }
    }
  }

  private remember(key: string, slide: PresentationSlide) {
    this.active.set(key, slide)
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
    for (const controller of this.pending.values()) controller.abort()
    this.pending.clear()
    this.active.clear()
    this.failed.clear()
    this.cache.clear()
    this.bytes = 0
  }
}
