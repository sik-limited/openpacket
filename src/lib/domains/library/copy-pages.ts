import { m } from '#lib/paraglide/messages.js'
import type { Visibility } from '../knowledge/evidence.ts'
export type CopyPage = {
  id: string
  version: string
  title: string
  html: string
  css: string
  js: string
  notes?: string
  visibility?: Visibility
  assetIds: string[]
  commonKeys: string[]
}
export type CopyAsset = { id: string; hash: string; bytes: Uint8Array }
export type CopyGroup = { id: string; pageIds: string[] }
export type CopyRelation = { id: string; from: string; to: string; kind: string }
export type CopySlideGroup = { id: string; pageIds: string[]; job?: string }
export type CopySource = {
  projectId: string
  pages: CopyPage[]
  assets: CopyAsset[]
  groups: CopyGroup[]
  relations: CopyRelation[]
  sequences: CopySlideGroup[]
  commonValues: Record<string, string>
}
export type CopyIds = {
  pages: Record<string, string>
  versions: Record<string, string>
  assets: Record<string, string>
  groups: Record<string, string>
  relations: Record<string, string>
  sequences: Record<string, string>
}
/** Build a detached import plan. Callers allocate globally unique IDs and commit atomically. */
export function copyPages(
  source: CopySource,
  selectedIds: string[],
  ids: CopyIds,
  destinationCommonKeys: string[]
) {
  const missing: { kind: string; id: string; referencedBy?: string }[] = []
  const selected = new Set(selectedIds)
  if (
    selected.size !== selectedIds.length ||
    new Set(source.pages.map((p) => p.id)).size !== source.pages.length
  )
    throw new Error(m.app_duplicate_slide_id())
  const pagesById = new Map(source.pages.map((page) => [page.id, page]))
  for (const id of selected) if (!pagesById.has(id)) missing.push({ kind: 'page', id })
  const pages = source.pages.filter((page) => selected.has(page.id))
  const usedAssets = new Set(pages.flatMap((page) => page.assetIds))
  const assets = source.assets.filter((asset) => usedAssets.has(asset.id))
  for (const page of pages) {
    for (const id of page.assetIds)
      if (!source.assets.some((asset) => asset.id === id))
        missing.push({ kind: 'asset', id, referencedBy: page.id })
    for (const key of page.commonKeys)
      if (!destinationCommonKeys.includes(key))
        missing.push({ kind: 'commonValue', id: key, referencedBy: page.id })
  }
  const groups = source.groups.filter((group) => group.pageIds.some((id) => selected.has(id)))
  const slideGroups = source.sequences.filter((slideGroup) =>
    slideGroup.pageIds.some((id) => selected.has(id))
  )
  const relations = source.relations.filter(
    (relation) => selected.has(relation.from) || selected.has(relation.to)
  )
  for (const relation of relations)
    for (const id of [relation.from, relation.to])
      if (!selected.has(id)) missing.push({ kind: 'relatedPage', id, referencedBy: relation.id })
  const mappings: [string, Record<string, string>, string[]][] = [
    ['page', ids.pages, pages.map((p) => p.id)],
    ['version', ids.versions, pages.map((p) => p.version)],
    ['asset', ids.assets, assets.map((a) => a.id)],
    ['group', ids.groups, groups.map((g) => g.id)],
    [
      'relation',
      ids.relations,
      relations.filter((r) => selected.has(r.from) && selected.has(r.to)).map((r) => r.id)
    ],
    ['sequence', ids.sequences, slideGroups.map((s) => s.id)]
  ]
  for (const [kind, map, keys] of mappings) {
    const output = keys.map((key) => map[key])
    if (
      output.some((id) => !id) ||
      new Set(output).size !== output.length ||
      output.some((id) => keys.includes(id))
    )
      throw new Error(m.app_new_id_invalid({ kind }))
  }
  return {
    origin: source.projectId,
    missing,
    pages: pages.map((page) => ({
      id: ids.pages[page.id],
      version: ids.versions[page.version],
      title: page.title,
      html: page.html,
      css: page.css,
      js: page.js,
      visibility: page.visibility ?? ('review' as Visibility),
      assetIds: page.assetIds
        .filter((id) => ids.assets[id] && assets.some((a) => a.id === id))
        .map((id) => ids.assets[id]),
      commonKeys: [...page.commonKeys],
      origin: { projectId: source.projectId, pageId: page.id, version: page.version }
    })),
    assets: assets.map((asset) => ({
      id: ids.assets[asset.id],
      hash: asset.hash,
      bytes: new Uint8Array(asset.bytes)
    })),
    groups: groups.map((group) => ({
      id: ids.groups[group.id],
      pageIds: group.pageIds.filter((id) => selected.has(id) && pagesById.has(id)).map((id) => ids.pages[id])
    })),
    relations: relations
      .filter(
        (r) => selected.has(r.from) && selected.has(r.to) && pagesById.has(r.from) && pagesById.has(r.to)
      )
      .map((r) => ({ id: ids.relations[r.id], from: ids.pages[r.from], to: ids.pages[r.to], kind: r.kind })),
    sequences: slideGroups.map((slideGroup) => ({
      id: ids.sequences[slideGroup.id],
      pageIds: slideGroup.pageIds
        .filter((id) => selected.has(id) && pagesById.has(id))
        .map((id) => ids.pages[id])
    }))
  }
}
