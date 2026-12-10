import { m } from '#lib/paraglide/messages.js'
import type { DatabaseSync } from 'node:sqlite'
import { DomUtils, parseDocument } from 'htmlparser2'
import type { Project, Slide, Source } from '../../../types.ts'
import type { readSubmission } from './freeze.ts'
import type { FrozenSnapshot, planSubmissionRestore } from './restore-plan.ts'

/** readSubmission must verify the submitted file SHA-256; getAsset must enforce project ownership,
 * verify its digest and MIME. The caller owns the transaction, revision check, checkpoint and SSE.
 * A failed transaction must discard the mutated in-memory project as well as roll back DB writes.
 */
export type SubmissionRestoreDependencies = {
  db: DatabaseSync
  readSubmission: (db: DatabaseSync, id: string) => ReturnType<typeof readSubmission>
  getAsset: (db: DatabaseSync, projectId: string, hash: string) => { bytes: Uint8Array; mime: string }
  referencedAssetHashes: (source: Source) => string[]
  planSubmissionRestore: typeof planSubmissionRestore
  store: (projectId: string, pageId: string, slide: Slide) => number
  createId: () => string
}
export function createGroupFromSubmission(
  project: Project,
  input: { submissionId: string; name: string },
  deps: SubmissionRestoreDependencies
) {
  const sql = deps.db
  const saved = deps.readSubmission(sql, input.submissionId)
  if (saved.projectId !== project.id) throw Error(m.app_submission_wrong_project())
  const snapshot = saved.snapshot as FrozenSnapshot
  if (
    !snapshot ||
    snapshot.revision !== saved.revision ||
    !Array.isArray(snapshot.pages) ||
    !snapshot.pages.length ||
    !Array.isArray(snapshot.order)
  )
    throw Error(m.app_submission_snapshot_invalid())
  const hashes = new Set<string>()
  for (const page of snapshot.pages) {
    if (
      !page ||
      !Array.isArray(page.assetHashes) ||
      !page.content ||
      typeof page.content.html !== 'string' ||
      typeof page.content.css !== 'string' ||
      typeof page.content.js !== 'string'
    )
      throw Error(m.app_submission_page_invalid())
    const declared = new Set(page.assetHashes),
      referenced = deps.referencedAssetHashes(page.content)
    if (
      declared.size !== page.assetHashes.length ||
      referenced.length !== declared.size ||
      referenced.some((hash) => !declared.has(hash))
    )
      throw Error(m.app_submission_asset_mismatch())
    for (const hash of declared) {
      if (typeof hash !== 'string') throw Error(m.app_submission_asset_invalid())
      hashes.add(hash)
    }
  }
  const assets = [...hashes].map((hash) => ({ hash, ...deps.getAsset(sql, project.id, hash) }))
  const plan = deps.planSubmissionRestore(snapshot, assets)
  const pageIds: string[] = []
  for (const item of plan.pages) {
    const document = parseDocument(item.content.html)
    for (const node of DomUtils.findAll((n) => 'attribs' in n, document.children)) {
      delete node.attribs['data-template']
      delete node.attribs['data-common-key']
    }
    const id = deps.createId(),
      title = item.title.slice(0, 140),
      html = DomUtils.getOuterHTML(document)
    const version = deps.store(project.id, id, {
      title,
      notes: '',
      html,
      css: item.content.css,
      js: item.content.js
    })
    const i = project.pages.length
    project.pages.push({
      id,
      title,
      version,
      x: (i % 4) * 372,
      y: Math.floor(i / 4) * 238,
      visibility: 'review',
      pageSize: item.pageSize
    })
    pageIds.push(id)
  }
  const groupId = deps.createId()
  project.slideGroups.unshift({
    id: groupId,
    name: input.name,
    job: saved.posting,
    order: pageIds,
    sourceSubmission: { id: saved.id, projectId: snapshot.projectId, revision: saved.revision }
  })
  return { label: m.app_submission_create_group(), groupId, pageIds }
}
