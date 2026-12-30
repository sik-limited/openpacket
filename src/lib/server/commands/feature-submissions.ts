import { compositionProject } from '../../domains/sequences/submission-routes'
import { m } from '#lib/paraglide/messages.js'
import { db, readProject, source } from '../db'
import { verifyExport } from '../domains/history/export-proof'
import { listSubmissions, readSubmission, freezeSubmission } from '../domains/history/freeze'
import { submissionSnapshot } from '../domains/history/snapshot'
import { resolveActivePresentation } from '#lib/domains/sequences/presentation.ts'
import { stage } from './files'
import { exportedFile, stageDownload, transferPath } from './disk-transfers'
import { MAX_TRANSFER_BYTES } from '../../commands/file-limits'
import { readFileSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { withReceipt } from './receipts'
import type { FeatureArgs } from '../../commands/features'
import type { Profile } from '../../tools'
export function saveSubmission(args: FeatureArgs<'save_submission'>, profile: Profile, requestId?: string) {
  const { projectId, fileId, ...metadata } = args
  readProject(projectId)
  const sql = db()
  return withReceipt(
    sql,
    { actor: profile, project: projectId, requestId, name: 'save_submission', args },
    () => {
      const { path, info } = exportedFile(fileId, profile)
      if (info.projectId !== projectId) throw Error('Expected a verified export of this project')
      const bytes = readFileSync(path)
      if (!verifyExport({ ...info, bytes }, info.proof)) throw Error(m.app_submission_proof_failed())
      const project = compositionProject(readProject(projectId, info.revision), info.compositionId)
      const composition = project.compositions?.find((item) => item.id === info.compositionId)
      const slideGroup = project.slideGroups.find((item) => item.id === project.activeGroupId)
      const snapshot = submissionSnapshot(sql, project, info.pageIds, source, resolveActivePresentation)
      return freezeSubmission(sql, {
        ...info,
        ...metadata,
        format: info.format as 'pdf' | 'png' | 'jpg' | 'zip',
        bytes,
        snapshot,
        posting: metadata.posting || composition?.job || slideGroup?.job || ''
      })
    }
  )
}

export function projectSubmissions(args: FeatureArgs<'list_submissions'>) {
  readProject(args.projectId)
  const sql = db()
  return listSubmissions(sql, args.projectId)
}

export async function getSubmission(args: FeatureArgs<'get_submission'>, profile: Profile) {
  const sql = db()
  const item = readSubmission(sql, args.id)
  readProject(item.projectId)
  if (args.download) {
    const mime: Record<string, string> = {
      pdf: 'application/pdf',
      png: 'image/png',
      jpg: 'image/jpeg',
      zip: 'application/zip'
    }
    const type = mime[item.format] ?? 'application/octet-stream'
    if (item.bytes.length <= MAX_TRANSFER_BYTES) return stage(item.bytes, type, profile, 'download')
    const path = transferPath()
    try {
      await writeFile(path, item.bytes, { flag: 'wx', mode: 0o600 })
      return await stageDownload(path, type, profile)
    } catch (error) {
      rmSync(path, { force: true })
      throw error
    }
  }
  const { bytes: _, ...metadata } = item
  return metadata
}
