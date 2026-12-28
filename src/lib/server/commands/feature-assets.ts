import { transaction } from '../transaction'
import { m } from '#lib/paraglide/messages.js'
import { db, readProject } from '../db'
import { listAssets, getAsset, putAsset } from '../domains/library/assets'
import { thumbnail } from '../render'
import { stage, takeUpload, releaseFile } from './files'
import { OperationError } from './errors'
import type { FeatureArgs } from '../../commands/features'
import type { Profile } from '../../tools'
export function listProjectAssets(args: FeatureArgs<'list_assets'>) {
  const sql = db()
  if (!sql.prepare('SELECT 1 FROM projects WHERE id=?').get(args.projectId))
    throw new OperationError(404, m.app_backup_project_missing())
  return { assets: listAssets(sql, args.projectId) }
}

export function downloadAsset(args: FeatureArgs<'get_asset'>, profile: Profile) {
  const sql = db()
  try {
    const { bytes, mime } = getAsset(sql, args.projectId, args.hash)
    return stage(bytes, mime, profile, 'download')
  } catch {
    throw new OperationError(404, m.app_asset_not_found())
  }
}

export async function downloadThumbnail(args: FeatureArgs<'get_thumbnail'>, profile: Profile) {
  const { projectId, revision, pageId, version } = args
  const project = readProject(projectId, revision)
  const bytes = await thumbnail(project, version, pageId)
  return stage(bytes, 'image/jpeg', profile, 'download')
}

export function uploadAsset(args: FeatureArgs<'upload_asset'>, profile: Profile) {
  const { fileId, name, projectId } = args,
    bytes = takeUpload(fileId, profile)
  const sql = db()
  const result = transaction(sql, () => putAsset(sql, projectId, name, bytes))
  releaseFile(fileId)
  return result
}
