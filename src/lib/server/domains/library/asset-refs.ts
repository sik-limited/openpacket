import { m } from '#lib/paraglide/messages.js'
import type { DatabaseSync } from 'node:sqlite'
import { readStoredAsset } from './assets.ts'
/** Call inside the same transaction that creates the immutable version. */
export function setVersionAssets(db: DatabaseSync, projectId: string, version: number, hashes: string[]) {
  if (
    !Number.isSafeInteger(version) ||
    version < 1 ||
    !db.prepare('SELECT 1 FROM versions WHERE version=?').get(version)
  )
    throw Error(m.app_asset_page_version_missing())
  if (new Set(hashes).size !== hashes.length) throw Error(m.app_asset_duplicate_reference())
  const check = db.prepare('SELECT 1 FROM project_assets WHERE project=? AND hash=?')
  for (const hash of hashes)
    if (!/^[a-f0-9]{64}$/.test(hash) || !check.get(projectId, hash))
      throw Error(m.app_asset_outside_project())
  if (db.prepare('SELECT 1 FROM asset_version_sets WHERE version=?').get(version))
    throw Error(m.app_asset_references_locked())
  db.prepare('INSERT INTO asset_version_sets VALUES(?)').run(version)
  const insert = db.prepare('INSERT INTO version_assets VALUES(?,?)')
  for (const hash of hashes) insert.run(version, hash)
}
export function versionAssets(db: DatabaseSync, version: number) {
  return db
    .prepare(
      'SELECT a.hash,a.mime,a.size FROM assets a JOIN version_assets r ON r.hash=a.hash WHERE r.version=? ORDER BY a.hash'
    )
    .all(version)
    .map((row) => ({
      hash: String(row.hash),
      ...readStoredAsset(db, String(row.hash), String(row.mime), Number(row.size))
    }))
}
