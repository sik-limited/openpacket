import { m } from '#lib/paraglide/messages.js'
import { fetchAsset } from '../../client'
import type { Source } from '../../types'

function dataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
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

// Keep bytes out of the command response, editor drafts and page history. The sandbox receives only local data URLs.
export async function previewAssets<T extends Source>(
  projectId: string,
  source: T,
  signal: AbortSignal
): Promise<T> {
  if (!source.html.includes('asset://') && !source.css.includes('asset://')) return source
  const { referencedAssetHashes, resolveAssetUrls } = await import('./asset-references')
  const hashes = referencedAssetHashes(source)
  const urls = new Map<string, string>()
  const load = async () => {
    for (let hash = hashes.pop(); hash; hash = hashes.pop()) {
      signal.throwIfAborted()
      const file = await fetchAsset(projectId, hash, signal)
      urls.set(hash, await dataUrl(file, signal))
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, hashes.length) }, load))
  return resolveAssetUrls(source, (hash) => urls.get(hash)!)
}
