import { m } from '#lib/paraglide/messages.js'
import { jpegDimensions, ThumbnailCache } from './thumbnail-cache'
import { thumbnailMaxEdge } from '../../page-format'

const maxFile = 8_000_000
type Jpeg = { blob: Blob; width: number; height: number }

async function readThumbnail(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, priority: 'low' })
  if (!response.ok) throw Error(m.app_thumbnail_unavailable())
  if (Number(response.headers.get('content-length')) > maxFile) throw Error(m.app_thumbnail_too_large())
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length > maxFile) throw Error(m.app_thumbnail_too_large())
  const { width, height } = jpegDimensions(bytes)
  if (width > thumbnailMaxEdge || height > thumbnailMaxEdge) throw Error(m.app_thumbnail_dimensions())
  return { value: { blob: new Blob([bytes], { type: 'image/jpeg' }), width, height }, bytes: bytes.length }
}

// One per editor. The URL includes the workspace, project, revision and presentation scope.
// Keep at most three HTTP/1.1 connections busy across both rail and canvas.
export class ThumbnailSources {
  private files = new ThumbnailCache<Jpeg>(32 * 1024 * 1024, 3)
  private readers = new Map<string, number>()
  private watchers = new Map<Element, (visible: boolean) => void>()
  private observer?: IntersectionObserver

  async read(url: string, signal: AbortSignal) {
    signal.throwIfAborted()
    this.readers.set(url, (this.readers.get(url) ?? 0) + 1)
    const release = () => {
      const remaining = (this.readers.get(url) ?? 1) - 1
      if (remaining) this.readers.set(url, remaining)
      else {
        this.readers.delete(url)
        if (signal.aborted) this.files.cancel(url)
      }
    }
    signal.addEventListener('abort', release, { once: true })
    try {
      const file = await this.files.load(url, (signal) => readThumbnail(url, signal), maxFile)
      signal.throwIfAborted()
      return file
    } finally {
      signal.removeEventListener('abort', release)
      if (!signal.aborted) release()
    }
  }

  // A rail image must not start a browser request during SSR/hydration. The first
  // intersection arrives after layout; only keep images near the scroll viewport.
  railImage = (node: HTMLImageElement, url: string) => {
    this.observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) this.watchers.get(entry.target)?.(entry.isIntersecting)
      },
      { rootMargin: '240px 0px' }
    )
    let visible = false
    let controller: AbortController | undefined
    let src: string | undefined
    const clear = () => {
      controller?.abort()
      controller = undefined
      if (src) URL.revokeObjectURL(src)
      src = undefined
      node.removeAttribute('src')
    }
    const load = () => {
      controller?.abort()
      const request = new AbortController()
      controller = request
      void this.read(url, request.signal).then(
        (file) => {
          if (request.signal.aborted) return
          if (src) URL.revokeObjectURL(src)
          src = URL.createObjectURL(file.blob)
          node.src = src
        },
        () => {
          if (!request.signal.aborted) clear()
        }
      )
    }
    this.watchers.set(node, (next) => {
      if (visible === next) return
      visible = next
      if (visible) load()
      else clear()
    })
    this.observer.observe(node)
    return {
      update(next: string) {
        if (next === url) return
        url = next
        if (visible) load()
      },
      destroy: () => {
        this.observer?.unobserve(node)
        this.watchers.delete(node)
        clear()
      }
    }
  }

  clear() {
    this.observer?.disconnect()
    this.watchers.clear()
    this.files.clear()
  }
}
