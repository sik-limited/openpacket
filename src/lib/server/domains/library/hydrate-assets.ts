import { m } from '#lib/paraglide/messages.js'
import { resolveAssetUrls } from '../../../domains/library/asset-references.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { Source } from '../../../types'
import { versionAssets } from './asset-refs.ts'

type Asset = { hash: string; mime: string; bytes: Uint8Array }
export function hydrateWithAssets<T extends Source>(source: T, assets: Asset[]): T {
  const byHash = new Map(assets.map((asset) => [asset.hash, asset]))
  const urls = new Map<string, string>()
  return resolveAssetUrls(source, (hash) => {
    const existing = urls.get(hash)
    if (existing) return existing
    const asset = byHash.get(hash)
    if (!asset) throw Error(m.app_library_unlinked_asset({ hash }))
    const url = `data:${asset.mime};base64,${Buffer.from(asset.bytes.buffer, asset.bytes.byteOffset, asset.bytes.byteLength).toString('base64')}`
    urls.set(hash, url)
    return url
  })
}
/** Call only after verifying the version belongs to the requesting project. */
export function hydrateVersionAssets<T extends Source>(db: DatabaseSync, version: number, source: T): T {
  const assets = versionAssets(db, version)
  const count = Number(db.prepare('SELECT count(*) AS n FROM version_assets WHERE version=?').get(version)?.n)
  if (count !== assets.length) throw Error(m.app_snapshot_asset_missing())
  return hydrateWithAssets(source, assets)
}
