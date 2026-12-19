import { db, workspaceEvents, readProject, checkpoint } from '../db'
import { m } from '#lib/paraglide/messages.js'
import { collectBackup, writeArchiveFile } from '../domains/history/backup'
import { restoreBackup, restoreBackupFile, importBackup } from '../domains/history/restore-copy'
import { takeUpload, releaseFile } from './files'
import { releaseUpload, stageDownload, transferPath, uploadedPath } from './disk-transfers'
import { rmSync } from 'node:fs'
import type { FeatureArgs } from '../../commands/features'
import type { Profile } from '../../tools'
/** Backups are written straight to a transfer file, so their size is limited only by disk space. */
export async function backupProject(args: FeatureArgs<'create_backup'>, profile: Profile) {
  const path = transferPath()
  try {
    writeArchiveFile(collectBackup(db(), args.projectId), path)
    return await stageDownload(path, 'application/octet-stream', profile)
  } catch (error) {
    rmSync(path, { force: true })
    throw error
  }
}
export function restoreProject(args: FeatureArgs<'restore_backup'>, profile: Profile) {
  const path = uploadedPath(args.fileId, profile)
  try {
    const result = path ? restoreBackupFile(db(), path) : restoreBackup(db(), takeUpload(args.fileId, profile))
    workspaceEvents().emit('change', result.projectId, readProject(result.projectId).revision)
    return result
  } finally {
    if (path) releaseUpload(args.fileId)
    else releaseFile(args.fileId)
  }
}
/** Copy a project's current state, assets and submissions through the backup importer, which remaps every ID. */
export function duplicateProject(args: FeatureArgs<'duplicate_project'>) {
  const source = readProject(args.projectId),
    { projectId } = importBackup(db(), collectBackup(db(), args.projectId, true)),
    copy = readProject(projectId)
  copy.title = [...m.gallery_copy_title({ title: source.title })].slice(0, 140).join('')
  copy.updated = Date.now()
  checkpoint(copy, m.app_history_title_changed())
  workspaceEvents().emit('change', projectId, copy.revision)
  return { projectId }
}
