import { db, workspaceEvents, readProject } from '../db'
import { createBackup } from '../domains/history/backup'
import { restoreBackup } from '../domains/history/restore-copy'
import { stage, takeUpload, releaseFile } from './files'
import type { FeatureArgs } from '../../commands/features'
import type { Profile } from '../../tools'
export function backupProject(args: FeatureArgs<'create_backup'>, profile: Profile) {
  return stage(createBackup(db(), args.projectId), 'application/octet-stream', profile, 'download')
}
export function restoreProject(args: FeatureArgs<'restore_backup'>, profile: Profile) {
  const bytes = takeUpload(args.fileId, profile),
    result = restoreBackup(db(), bytes)
  workspaceEvents().emit('change', result.projectId, readProject(result.projectId).revision)
  releaseFile(args.fileId)
  return result
}
