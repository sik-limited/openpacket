import { m } from '#lib/paraglide/messages.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Project, Slide } from '../../../types'
import { referencedAssetHashes } from '../../../domains/library/asset-references.ts'
import { initializeAssets } from '../library/assets.ts'
import { versionAssets } from '../library/asset-refs.ts'
import { pageSizeOf } from '../../../page-format.ts'
/** Resolver must be the same resolver and settings used to generate the signed export. */
export function submissionSnapshot(
  db: DatabaseSync,
  project: Project,
  ids: string[],
  readSource: (version: number) => Slide,
  resolve: (project: Project, id: string, source: Slide) => Slide
) {
  initializeAssets(db)
  if (new Set(ids).size !== ids.length) throw Error(m.app_submission_duplicate_slide())
  const cards = new Map(project.pages.map((page) => [page.id, page]))
  const pages = ids.map((id) => {
    const card = cards.get(id)
    if (!card) throw Error(m.app_snapshot_slide_missing())
    const raw = readSource(card.version),
      content = resolve(project, id, raw)
    const assetHashes = referencedAssetHashes(content),
      stored = versionAssets(db, card.version)
    const count = Number(
      db.prepare('SELECT count(*) AS n FROM version_assets WHERE version=?').get(card.version)?.n
    )
    if (count !== stored.length) throw Error(m.app_snapshot_asset_missing())
    const available = new Set(stored.map((asset) => asset.hash))
    if (assetHashes.some((hash) => !available.has(hash))) throw Error(m.app_snapshot_asset_reference())
    return {
      id,
      version: card.version,
      title: card.title,
      content,
      assetHashes,
      pageSize: { ...pageSizeOf(project, card) }
    }
  })
  return {
    projectId: project.id,
    revision: project.revision,
    sequenceId: project.activeGroupId ?? null,
    order: [...ids],
    pages
  }
}
