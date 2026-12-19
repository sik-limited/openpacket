import { m } from '#lib/paraglide/messages.js'
import { createHash } from 'node:crypto'
import { closeSync, fstatSync, openSync, readSync, writeSync } from 'node:fs'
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
/**
 * Gather the rows a backup needs, with binary data as Buffers. `currentOnly` keeps only the
 * current revision's history row, for in-process copies that never leave the server.
 */
export function collectBackup(db: DatabaseSync, projectId: string, currentOnly = false) {
  initializeSubmissions(db)
  initializeAssets(db)
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId)
  if (!project) throw Error(m.app_backup_project_missing())
  const files = listAssets(db, projectId)
  // History and version text is scanned row by row and re-read only when the archive is written,
  // so memory stays flat no matter how many revisions a project has.
  const where = currentOnly ? 'project=? AND revision=?' : 'project=?',
    keys = currentOnly ? [projectId, project.revision as number] : [projectId]
  const readHistory = db.prepare('SELECT data FROM history WHERE project=? AND revision=?')
  const history = db
    .prepare(
      `SELECT project,revision,at,kind,label,length(CAST(data AS BLOB)) AS size FROM history
       WHERE ${where} ORDER BY revision`
    )
    .all(...keys)
    .map(({ size, ...row }) => ({
      ...row,
      data: lazy(Number(size), () => Buffer.from(String(readHistory.get(projectId, row.revision)!.data)))
    }))
  const versions = new Set<number>(),
    externalFiles = new Set<string>()
  const states = function* () {
    yield String(project.data)
    for (const row of db.prepare(`SELECT data FROM history WHERE ${where} ORDER BY revision`).iterate(...keys))
      yield String(row.data)
  }
  for (const text of states()) {
    const data = JSON.parse(text)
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
  const query = db.prepare(
    'SELECT version,length(CAST(source AS BLOB)) AS source,length(CAST(wiki AS BLOB)) AS wiki FROM versions WHERE version=?'
  )
  const readVersion = db.prepare('SELECT source,wiki FROM versions WHERE version=?')
  const column = (version: number, name: 'source' | 'wiki') => () =>
    Buffer.from(String(readVersion.get(version)![name]))
  const records = [...versions].map((version) => {
    const row = query.get(version)
    if (!row) throw Error(m.app_backup_no_versions())
    return {
      version,
      source: lazy(Number(row.source), column(version, 'source')),
      wiki: lazy(Number(row.wiki), column(version, 'wiki'))
    }
  })
  // Media is loaded one item at a time when written, so archive size is bounded by disk, not memory.
  const readSubmission = db.prepare('SELECT bytes FROM submissions WHERE id=?')
  const submissions = db
    .prepare(
      `SELECT id,project_id,revision,created,format,company,role,posting,snapshot,sha256,length(bytes) AS size
       FROM submissions WHERE project_id=?`
    )
    .all(projectId)
    .map(({ size, ...row }) => ({
      ...row,
      bytes: lazy(Number(size), () => Buffer.from(readSubmission.get(row.id)!.bytes as Uint8Array))
    }))
  const assets = files.map((row) => {
    const hash = String(row.hash)
    return {
      hash,
      mime: row.mime,
      name: row.name,
      bytes: lazy(Number(row.size), () => getAsset(db, projectId, hash).bytes)
    }
  })
  const assetRefs = [...versions].flatMap((version) =>
    db.prepare('SELECT version,hash FROM version_assets WHERE version=?').all(version)
  )
  const assetSets = [...versions].filter((version) =>
    db.prepare('SELECT 1 FROM asset_version_sets WHERE version=?').get(version)
  )
  return {
    project,
    history,
    versions: records,
    submissions,
    assets,
    assetRefs,
    assetSets,
    externalReferences: [...externalFiles].map((path) => ({ kind: 'file', path, included: false }))
  }
}
/** Bytes that are read only when an archive is written or a restore inserts them. */
export type Lazy = { size: number; load: () => Buffer }
export const lazy = (size: number, load: () => Buffer): Lazy => ({ size, load })
const bytesOf = (value: Buffer | Lazy) => {
  if (Buffer.isBuffer(value)) return value
  const bytes = value.load()
  if (bytes.length !== value.size) throw Error(m.app_asset_integrity())
  return bytes
}
type Text = string | Buffer | Lazy
const binary = (value: Text) => (typeof value === 'string' ? Buffer.from(value) : value)
const sizeOf = (value: Buffer | Lazy) => (Buffer.isBuffer(value) ? value.length : value.size)

const ARCHIVE_MAGIC = BACKUP_FORMAT + ' 2 '
const HEADER_LENGTH = ARCHIVE_MAGIC.length + 64 + 1 + 12 + 1
const corrupt = (): never => {
  throw Error(m.app_backup_corrupt())
}
type BlobRef = { offset: number; length: number }
type Sink = (bytes: Buffer) => void
/**
 * Binary archive: a fixed-width header `openpacket-backup 2 <sha256> <manifest bytes>\n`, a JSON
 * manifest, then raw media, submission and history bytes the manifest points into. Nothing large
 * is base64-encoded or embedded in a JS string. The hash covers everything after the header.
 * Returns the header, which must be written in front of the body once the hash is known.
 */
function encodeArchive(data: Record<string, any>, write: Sink) {
  const blobs: { value: Buffer | Lazy }[] = []
  let offset = 0
  const ref = (value: Buffer | Lazy): BlobRef => {
    blobs.push({ value })
    const blob = { offset, length: sizeOf(value) }
    offset += blob.length
    return blob
  }
  const manifest = Buffer.from(
    JSON.stringify({
      ...data,
      history: data.history.map((row: { data: Text }) => ({ ...row, data: ref(binary(row.data)) })),
      versions: data.versions.map((row: { source: Text; wiki: Text }) => ({
        ...row,
        source: ref(binary(row.source)),
        wiki: ref(binary(row.wiki))
      })),
      submissions: data.submissions.map((row: { bytes: Buffer | Lazy }) => ({ ...row, bytes: ref(row.bytes) })),
      assets: data.assets.map((row: { bytes: Buffer | Lazy }) => ({ ...row, bytes: ref(row.bytes) }))
    })
  )
  const hash = createHash('sha256')
  const emit = (bytes: Buffer) => {
    hash.update(bytes)
    write(bytes)
  }
  emit(manifest)
  for (const blob of blobs) emit(bytesOf(blob.value))
  return Buffer.from(
    ARCHIVE_MAGIC + hash.digest('hex') + ' ' + String(manifest.length).padStart(12, '0') + '\n'
  )
}
export function writeArchive(data: Record<string, any>): Buffer {
  const parts: Buffer[] = []
  const header = encodeArchive(data, (bytes) => parts.push(bytes))
  return Buffer.concat([header, ...parts])
}
/** Stream an archive straight to `path`, holding at most one media item in memory. */
export function writeArchiveFile(data: Record<string, any>, path: string) {
  const fd = openSync(path, 'wx', 0o600)
  try {
    let position = HEADER_LENGTH
    const header = encodeArchive(data, (bytes) => {
      writeSync(fd, bytes, 0, bytes.length, position)
      position += bytes.length
    })
    if (header.length !== HEADER_LENGTH) throw Error(m.app_backup_corrupt())
    writeSync(fd, header, 0, header.length, 0)
    return position
  } finally {
    closeSync(fd)
  }
}
type Source = { size: number; read: (offset: number, length: number) => Buffer }
function decodeArchive(source: Source): Record<string, any> {
  const head = source.read(0, Math.min(200, source.size))
  const end = head.indexOf(10)
  if (end < 0) return corrupt()
  const match = /^openpacket-backup 2 ([a-f0-9]{64}) (\d{1,12})$/.exec(head.subarray(0, end).toString('latin1'))
  if (!match) return corrupt()
  const bodyStart = end + 1,
    bodySize = source.size - bodyStart,
    manifestLength = Number(match[2])
  if (manifestLength > bodySize) return corrupt()
  const hash = createHash('sha256')
  for (let at = 0; at < bodySize; at += 1 << 22)
    hash.update(source.read(bodyStart + at, Math.min(1 << 22, bodySize - at)))
  if (hash.digest('hex') !== match[1]) return corrupt()
  const blobStart = bodyStart + manifestLength,
    blobSize = bodySize - manifestLength
  let data: Record<string, any>
  try {
    data = JSON.parse(source.read(bodyStart, manifestLength).toString('utf8'))
  } catch {
    return corrupt()
  }
  if (
    !data ||
    typeof data !== 'object' ||
    !Array.isArray(data.assets) ||
    !Array.isArray(data.submissions) ||
    !Array.isArray(data.history) ||
    !Array.isArray(data.versions)
  )
    return corrupt()
  const blob = (value: unknown) => {
    const ref = value as BlobRef
    if (
      !ref ||
      !Number.isSafeInteger(ref.offset) ||
      !Number.isSafeInteger(ref.length) ||
      ref.offset < 0 ||
      ref.length < 0 ||
      ref.offset + ref.length > blobSize
    )
      return corrupt()
    return ref
  }
  const view = (value: unknown) => {
    const ref = blob(value)
    return lazy(ref.length, () => source.read(blobStart + ref.offset, ref.length))
  }
  const resolve = (row: { bytes?: unknown }) => ({ ...row, bytes: view(row?.bytes) })
  return {
    ...data,
    history: data.history.map((row: { data?: unknown }) => ({ ...row, data: view(row?.data) })),
    versions: data.versions.map((row: { source?: unknown; wiki?: unknown }) => ({
      ...row,
      source: view(row?.source),
      wiki: view(row?.wiki)
    })),
    assets: data.assets.map(resolve),
    submissions: data.submissions.map(resolve)
  }
}
/** Parse and verify an in-memory archive; media comes back as lazy views. */
export function readArchive(bytes: Uint8Array): Record<string, any> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return decodeArchive({ size: buffer.length, read: (at, length) => buffer.subarray(at, at + length) })
}
/** Parse and verify an archive on disk. The caller keeps `fd` open until the restore finishes. */
export function readArchiveFile(fd: number): Record<string, any> {
  const size = fstatSync(fd).size
  return decodeArchive({
    size,
    read: (at, length) => {
      const bytes = Buffer.allocUnsafe(length)
      let done = 0
      while (done < length) {
        const n = readSync(fd, bytes, done, length - done, at + done)
        if (!n) return corrupt()
        done += n
      }
      return bytes
    }
  })
}
export const isArchive = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, ARCHIVE_MAGIC.length)).toString(
    'latin1'
  ) === ARCHIVE_MAGIC
/** Export only versions referenced by this project's current state or its saved history. */
export function createBackup(db: DatabaseSync, projectId: string): Uint8Array {
  return writeArchive(collectBackup(db, projectId))
}
