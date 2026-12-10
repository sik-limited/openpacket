import { MAX_TRANSFER_BYTES } from '../../../commands/file-limits.ts'
import { m } from '#lib/paraglide/messages.js'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { initializeSubmissions } from './freeze.ts'
import { getAsset, listAssets, initializeAssets } from '../library/assets.ts'

export type BackupData = {
  project: Record<string, unknown>
  history: Record<string, unknown>[]
  versions: Record<string, unknown>[]
  submissions: Record<string, unknown>[]
}
export const checksum = (value: string) => createHash('sha256').update(value).digest('hex')
export const BACKUP_FORMAT = 'openpacket-backup'
/** Export only versions referenced by this project's current state or its saved history. */
export function createBackup(db: DatabaseSync, projectId: string): Uint8Array {
  initializeSubmissions(db)
  initializeAssets(db)
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId)
  if (!project) throw Error(m.app_backup_project_missing())
  const files = listAssets(db, projectId)
  const submissionsSize = db
    .prepare('SELECT coalesce(sum(length(bytes)),0) AS size FROM submissions WHERE project_id=?')
    .get(projectId)!
  // Reject oversized media sets before reading files or allocating the base64 strings.
  const binarySize = files.reduce((sum, file) => sum + Number(file.size), Number(submissionsSize.size))
  if (Math.ceil(binarySize / 3) * 4 > MAX_TRANSFER_BYTES) throw Error(m.app_backup_too_large())
  const history = db.prepare('SELECT * FROM history WHERE project=? ORDER BY revision').all(projectId)
  const versions = new Set<number>(),
    externalFiles = new Set<string>()
  for (const row of [project, ...history]) {
    const data = JSON.parse(String(row.data))
    if (!Array.isArray(data.pages)) throw Error(m.app_backup_project_page())
    for (const page of data.pages) versions.add(page.version)
    for (const evidence of data.evidence ?? []) {
      if (
        evidence.source?.kind === 'file' &&
        typeof evidence.source.path === 'string' &&
        evidence.source.path
      )
        externalFiles.add(evidence.source.path)
      const version = Number(evidence.source?.version)
      if (!Number.isSafeInteger(version) || version <= 0 || String(version) !== evidence.source.version)
        throw Error(m.app_backup_evidence_version())
      versions.add(version)
    }
    for (const overrides of [
      data.defaultOverrides ?? {},
      ...(data.slideGroups ?? []).map((slideGroup: { overrides?: unknown }) => slideGroup.overrides ?? {})
    ])
      for (const items of Object.values(overrides) as { sourceVersion: string }[][])
        for (const item of items) {
          const version = Number(item.sourceVersion)
          if (!Number.isSafeInteger(version) || version <= 0 || String(version) !== item.sourceVersion)
            throw Error(m.app_backup_group_text_version())
          versions.add(version)
        }
    for (const proposal of data.proposals ?? [])
      for (const change of proposal.changes ?? []) {
        const version = Number(change.expectedVersion)
        if (!Number.isSafeInteger(version) || version <= 0 || String(version) !== change.expectedVersion)
          throw Error(m.app_backup_proposal_version())
        versions.add(version)
      }
  }
  const query = db.prepare('SELECT version,source,wiki FROM versions WHERE version=?')
  const records = [...versions].map((version) => {
    const row = query.get(version)
    if (!row) throw Error(m.app_backup_no_versions())
    return row
  })
  const submissions = db
    .prepare('SELECT * FROM submissions WHERE project_id=?')
    .all(projectId)
    .map((row) => ({ ...row, bytes: Buffer.from(row.bytes as Uint8Array).toString('base64') }))
  const assets = files.map((row) => {
    const hash = String(row.hash)
    const { bytes, mime } = getAsset(db, projectId, hash)
    return { hash, mime, name: row.name, bytes: bytes.toString('base64') }
  })
  const assetRefs = [...versions].flatMap((version) =>
    db.prepare('SELECT version,hash FROM version_assets WHERE version=?').all(version)
  )
  const assetSets = [...versions].filter((version) =>
    db.prepare('SELECT 1 FROM asset_version_sets WHERE version=?').get(version)
  )
  const payload = JSON.stringify({
    project,
    history,
    versions: records,
    submissions,
    assets,
    assetRefs,
    assetSets,
    externalReferences: [...externalFiles].map((path) => ({ kind: 'file', path, included: false }))
  })
  const envelope = JSON.stringify({ format: BACKUP_FORMAT, sha256: checksum(payload), payload })
  if (Buffer.byteLength(envelope) > MAX_TRANSFER_BYTES) throw Error(m.app_backup_too_large())
  return Buffer.from(envelope)
}
