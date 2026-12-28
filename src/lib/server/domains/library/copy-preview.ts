import { m } from '#lib/paraglide/messages.js'
import { parseDocument, DomUtils } from 'htmlparser2'
import type { DatabaseSync } from 'node:sqlite'
import type { Project, Slide } from '../../../types'
import { referencedAssetHashes } from '../../../domains/library/asset-references.ts'
import { versionAssets } from './asset-refs.ts'
import { restrictedVisibility } from '../delivery/visibility.ts'
import { signExport, verifyExport } from '../history/export-proof.ts'
import { pageSizeOf } from '../../../page-format.ts'

export type CopySelection = {
  sourceProjectId: string
  sourceRevision: number
  sourceCurrentRevision: number
  targetProjectId: string
  targetRevision: number
  pageIds: string[]
}
function proofInput(input: CopySelection) {
  return {
    projectId: input.targetProjectId,
    revision: input.targetRevision,
    format: 'copy-preview',
    pageIds: input.pageIds,
    bytes: Buffer.from(
      JSON.stringify([input.sourceProjectId, input.sourceRevision, input.sourceCurrentRevision])
    )
  }
}
export const signCopyPreview = (input: CopySelection) => signExport(proofInput(input))
export const verifyCopyPreview = (input: CopySelection, token: string) =>
  verifyExport(proofInput(input), token)

/** Read only: callers must re-read both current projects and regenerate this plan within the write transaction. */
export function previewCopy(
  db: DatabaseSync,
  sourceProject: Project,
  targetProject: Project,
  pageIds: string[],
  readSource: (version: number) => Slide,
  currentSource: Project = sourceProject
) {
  if (sourceProject.id === targetProject.id) throw Error(m.app_copy_different_projects())
  if (!pageIds.length || new Set(pageIds).size !== pageIds.length)
    throw Error(m.app_copy_empty_or_duplicate())
  const selected = new Set(pageIds),
    cards = new Map(sourceProject.pages.map((page) => [page.id, page]))
  const values =
    (targetProject as Project & { commonValues?: Record<string, { value?: unknown; version?: unknown }> })
      .commonValues ?? {}
  const targetKeys = new Set(
    Object.entries(values)
      .filter(
        ([, value]) =>
          value && typeof value.value === 'string' && typeof value.version === 'string' && !!value.version
      )
      .map(([key]) => key)
  )
  const missing: {
    kind: 'page' | 'asset' | 'commonValue' | 'prerequisite' | 'companion'
    id: string
    pageId: string
  }[] = []
  const hasAssets = !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='version_assets'")
    .get()
  const pages = pageIds.flatMap((pageId) => {
    const card = cards.get(pageId)
    if (!card) {
      missing.push({ kind: 'page', id: pageId, pageId })
      return []
    }
    const slide = readSource(card.version)
    const assetHashes = referencedAssetHashes(slide)
    const available = hasAssets ? versionAssets(db, card.version) : []
    const allowed = new Set(
      available
        .filter((asset) =>
          db
            .prepare('SELECT 1 FROM project_assets WHERE project=? AND hash=?')
            .get(sourceProject.id, asset.hash)
        )
        .map((asset) => asset.hash)
    )
    for (const hash of assetHashes) if (!allowed.has(hash)) missing.push({ kind: 'asset', id: hash, pageId })
    const doc = parseDocument(slide.html)
    const commonKeys = [
      ...new Set(
        DomUtils.findAll(
          (node) => 'attribs' in node && typeof node.attribs['data-common-key'] === 'string',
          doc.children
        ).map((node) => node.attribs['data-common-key'])
      )
    ]
    for (const key of commonKeys)
      if (!targetKeys.has(key)) missing.push({ kind: 'commonValue', id: key, pageId })
    const dependencies = sourceProject.dependencies?.[pageId]
    for (const id of dependencies?.requires ?? [])
      if (!selected.has(id)) missing.push({ kind: 'prerequisite', id, pageId })
    for (const id of dependencies?.companions ?? [])
      if (!selected.has(id)) missing.push({ kind: 'companion', id, pageId })
    return [
      {
        id: pageId,
        version: card.version,
        title: card.title,
        pageSize: { ...pageSizeOf(sourceProject, card) },
        visibility: restrictedVisibility(
          card.visibility,
          currentSource.pages.find((page) => page.id === card.id)?.visibility
        ),
        assetHashes,
        commonKeys,
        requires: [...(dependencies?.requires ?? [])],
        companions: [...(dependencies?.companions ?? [])]
      }
    ]
  })
  return {
    sourceProjectId: sourceProject.id,
    sourceRevision: sourceProject.revision,
    targetProjectId: targetProject.id,
    targetRevision: targetProject.revision,
    pages,
    missing,
    valid: !missing.some((item) => item.kind === 'page' || item.kind === 'asset')
  }
}
