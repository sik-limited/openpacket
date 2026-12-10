import { m } from '#lib/paraglide/messages.js'
import { createHash } from 'node:crypto'
import { pageSizeSchema } from '../../../commands/page-size.ts'
import type { PageSize } from '../../../types.ts'

export type FrozenPage = {
  id: string
  version: number
  title: string
  content: { html: string; css: string; js: string }
  assetHashes: string[]
  pageSize: PageSize
}
export type FrozenSnapshot = { projectId: string; revision: number; order: string[]; pages: FrozenPage[] }
export type RestoreAsset = { hash: string; mime: string; bytes: Uint8Array }
/** Prepare a detached copy; the DB caller must allocate IDs and commit every item atomically. */
export function planSubmissionRestore(snapshot: FrozenSnapshot, assets: RestoreAsset[]) {
  if (
    !snapshot ||
    !Array.isArray(snapshot.pages) ||
    !Array.isArray(snapshot.order) ||
    !snapshot.projectId ||
    !Number.isSafeInteger(snapshot.revision)
  )
    throw Error(m.app_submission_snapshot_invalid())
  const pages = new Map<string, FrozenPage>()
  for (const page of snapshot.pages) {
    if (
      !page.id ||
      pages.has(page.id) ||
      !Number.isSafeInteger(page.version) ||
      page.version < 1 ||
      !page.content ||
      typeof page.content.html !== 'string' ||
      typeof page.content.css !== 'string' ||
      typeof page.content.js !== 'string' ||
      !Array.isArray(page.assetHashes) ||
      !pageSizeSchema.safeParse(page.pageSize).success
    )
      throw Error(m.app_submission_source_missing())
    pages.set(page.id, page)
  }
  if (
    new Set(snapshot.order).size !== snapshot.order.length ||
    snapshot.order.some((id) => !pages.has(id)) ||
    snapshot.order.length !== pages.size
  )
    throw Error(m.app_submission_order_mismatch())
  const byHash = new Map<string, RestoreAsset>()
  for (const asset of assets) {
    if (
      byHash.has(asset.hash) ||
      !/^[a-f0-9]{64}$/.test(asset.hash) ||
      createHash('sha256').update(asset.bytes).digest('hex') !== asset.hash
    )
      throw Error(m.app_asset_integrity())
    byHash.set(asset.hash, asset)
  }
  const required = new Set(snapshot.pages.flatMap((page) => page.assetHashes))
  for (const hash of required) if (!byHash.has(hash)) throw Error(m.app_submission_asset_missing({ hash }))
  return {
    source: { projectId: snapshot.projectId, revision: snapshot.revision },
    pages: snapshot.order.map((id) => {
      const page = pages.get(id)!
      return {
        originalId: page.id,
        originalVersion: page.version,
        title: page.title,
        pageSize: structuredClone(page.pageSize),
        content: structuredClone(page.content),
        assetHashes: [...page.assetHashes]
      }
    }),
    assets: [...required].map((hash) => {
      const asset = byHash.get(hash)!
      return { hash, mime: asset.mime, bytes: new Uint8Array(asset.bytes) }
    })
  }
}
