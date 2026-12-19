import { m } from '#lib/paraglide/messages.js'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { MAX_ASSET_BYTES, assetLimitForMime } from '../../../domains/library/asset-formats.ts'
import { readAssetFile, removeAssetFile, saveAssetFile } from './asset-files.ts'
import { transaction } from '../../transaction.ts'
import { isoMediaMime, isWebMVideo } from './asset-media.ts'
import { isStaticSvg } from './asset-svg.ts'

export { MAX_ASSET_BYTES }
export function initializeAssets(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS assets(hash TEXT PRIMARY KEY, mime TEXT NOT NULL, size INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS project_assets(project TEXT NOT NULL, hash TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(project,hash));
    CREATE TABLE IF NOT EXISTS version_assets(version INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY(version,hash));
    CREATE TABLE IF NOT EXISTS asset_version_sets(version INTEGER PRIMARY KEY);`)
}
export function assetMime(bytes: Uint8Array): string {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return 'image/png'
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg'
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp'
  if (b.length >= 6 && ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6))) return 'image/gif'
  if (b.length >= 4) {
    const sig = b.toString('ascii', 0, 4)
    if (sig === 'wOFF') return 'font/woff'
    if (sig === 'wOF2') return 'font/woff2'
    if (sig === 'OTTO') return 'font/otf'
    if (b.readUInt32BE(0) === 0x00010000) return 'font/ttf'
  }
  try {
    const isoMime = isoMediaMime(b)
    if (isoMime) return isoMime
    if (isWebMVideo(b)) return 'video/webm'
    if (b.subarray(0, 128).toString('utf8').trimStart().startsWith('<') && isStaticSvg(b))
      return 'image/svg+xml'
  } catch {
    // A malformed media container fails the same validation as an unsupported format.
  }
  throw Error(m.app_asset_unsupported_format())
}

export function inspectAssetBytes(bytes: Uint8Array) {
  if (!bytes.byteLength || bytes.byteLength > MAX_ASSET_BYTES) throw Error(m.app_asset_size_limit_exceeded())
  const mime = assetMime(bytes)
  if (bytes.byteLength > assetLimitForMime(mime)) throw Error(m.app_asset_size_limit_exceeded())
  return mime
}

export function verifyAssetMime(bytes: Uint8Array, mime: string) {
  try {
    if (inspectAssetBytes(bytes) === mime) return
  } catch {
    // Stored data must match the MIME and limits recorded at ingestion.
  }
  throw Error(m.app_asset_integrity())
}

export function readStoredAsset(db: DatabaseSync, hash: string, mime: string, size: number) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > assetLimitForMime(mime))
    throw Error(m.app_asset_integrity())
  const bytes = readAssetFile(db, hash, size)
  verifyAssetMime(bytes, mime)
  return { bytes, mime }
}

export function registerAssetBytes(db: DatabaseSync, hash: string, mime: string, data: Uint8Array) {
  const registered = db.prepare('SELECT mime,size FROM assets WHERE hash=?').get(hash)
  if (registered && (registered.mime !== mime || registered.size !== data.byteLength))
    throw Error(m.app_asset_integrity())
  saveAssetFile(db, hash, data)
  db.prepare('INSERT OR IGNORE INTO assets(hash,mime,size) VALUES(?,?,?)').run(hash, mime, data.byteLength)
}

export function putAsset(db: DatabaseSync, projectId: string, name: string, data: Uint8Array) {
  if (!db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId))
    throw Error(m.app_backup_project_missing())
  const mime = inspectAssetBytes(data),
    hash = createHash('sha256').update(data).digest('hex')
  // Names are display labels, never filesystem paths or HTTP headers.
  const label = name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 160) || 'asset'
  registerAssetBytes(db, hash, mime, data)
  const inserted = db
    .prepare('INSERT OR IGNORE INTO project_assets VALUES(?,?,?)')
    .run(projectId, hash, label)
  const savedName = inserted.changes
    ? label
    : String(
        db.prepare('SELECT name FROM project_assets WHERE project=? AND hash=?').get(projectId, hash)!.name
      )
  return { hash, mime, size: data.byteLength, name: savedName }
}
export function listAssets(db: DatabaseSync, projectId: string) {
  return db
    .prepare(
      'SELECT a.hash,a.mime,a.size,p.name FROM assets a JOIN project_assets p ON p.hash=a.hash WHERE p.project=? ORDER BY p.name,a.hash'
    )
    .all(projectId)
}
export function getAsset(db: DatabaseSync, projectId: string, hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error(m.app_asset_invalid_identifier())
  const row = db
    .prepare(
      `SELECT a.mime,a.size FROM assets a JOIN project_assets p ON p.hash=a.hash
       JOIN projects ON projects.id=p.project WHERE p.project=? AND a.hash=?`
    )
    .get(projectId, hash)
  if (!row) throw Error(m.app_asset_not_found())
  return readStoredAsset(db, hash, String(row.mime), Number(row.size))
}

export function removeUnusedAssets(db: DatabaseSync, hashes: string[]) {
  if (!hashes.length) return
  transaction(db, () => {
    const unused = db.prepare(`SELECT hash FROM assets WHERE hash IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM project_assets p WHERE p.hash=assets.hash)
      AND NOT EXISTS (SELECT 1 FROM version_assets v WHERE v.hash=assets.hash)`)
    const remove = db.prepare('DELETE FROM assets WHERE hash=?')
    for (const { hash } of unused.all(JSON.stringify(hashes))) {
      removeAssetFile(db, String(hash))
      remove.run(hash)
    }
  })
}
