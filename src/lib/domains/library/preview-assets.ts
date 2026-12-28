import { m } from '#lib/paraglide/messages.js'
import type { Source } from '../../types'

export function dataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) reject(signal.reason)
      else if (typeof reader.result === 'string') resolve(reader.result)
      else reject(Error(m.panel_asset_read_error()))
    }
    reader.readAsDataURL(blob)
  })
}

export function scriptFree(source: Source) {
  return !source.js.trim() && !/<script\b/i.test(source.html)
}

// Only the same-origin, script-free editor can use parent-owned blob URLs.
// Allocate them at mount, so cache eviction cannot invalidate an active frame.
export type EditorMedia = { withMedia?: (url: (file: Blob) => string) => Source }

export async function previewAssets<T extends Source>(
  source: T,
  signal: AbortSignal,
  loadMedia: (hash: string) => Promise<Blob | string>
): Promise<T & EditorMedia> {
  if (!source.html.includes('asset://') && !source.css.includes('asset://')) return source
  const { referencedAssetHashes, resolveAssetUrls } = await import('./asset-references')
  const hashes = referencedAssetHashes(source)
  const urls = new Map<string, string>()
  const files = new Map<string, Blob>()
  const load = async () => {
    for (let hash = hashes.pop(); hash; hash = hashes.pop()) {
      signal.throwIfAborted()
      const media = await loadMedia(hash)
      if (typeof media === 'string') urls.set(hash, media)
      else files.set(hash, media)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, hashes.length) }, load))
  if (!files.size) return resolveAssetUrls(source, (hash) => urls.get(hash)!)
  return {
    ...source,
    withMedia(url) {
      const local = new Map(urls)
      for (const [hash, file] of files) local.set(hash, url(file))
      return resolveAssetUrls(source, (hash) => local.get(hash)!)
    }
  }
}
