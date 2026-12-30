import { m } from '#lib/paraglide/messages.js'
import { checkExportAccess } from './export-access'
import { signExportDigest, type ExportMetadata } from '../domains/history/export-proof'
import { operationSignal } from '../operation'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  createReadStream,
  createWriteStream,
  mkdirSync,
  openSync,
  readSync,
  rmSync,
  statSync
} from 'node:fs'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { workspaceDirectory, workspaceLocal, workspaceId } from '../workspace.ts'
import { workspaceUrl } from '../../workspace-url.ts'
import type { Profile } from '../../tools'

/**
 * Large transfers (backups and exports) live in files under the workspace instead of the in-memory pool, so
 * their size is bounded by free disk space. Files are removed after a one-time backup is served, once
 * an upload is consumed, after the lifetime below, and on the first use after a restart.
 */
type DiskTransfer = {
  path: string
  size: number
  sha256: string
  mime: string
  profile: Profile
  kind: 'upload' | 'download'
  exportInfo?: ExportMetadata & { proof: string }
  expires: number
}
const lifetime = 600_000
const maxTransfers = 128
const transfers = workspaceLocal(() => {
  const directory = join(workspaceDirectory(), 'transfers')
  rmSync(directory, { recursive: true, force: true })
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  return { directory, files: new Map<string, DiskTransfer>() }
})

/** A fresh path inside the transfer directory for a file about to be written. */
export function transferPath() {
  return join(transfers().directory, randomUUID())
}
export function exportPath() {
  if (transfers().files.size >= maxTransfers) throw Error(m.export_storage_full())
  return transferPath()
}

function remove(fileId: string) {
  const store = transfers(),
    file = store.files.get(fileId)
  store.files.delete(fileId)
  if (file) rmSync(file.path, { force: true })
}
function register(
  path: string,
  mime: string,
  profile: Profile,
  kind: DiskTransfer['kind'],
  sha256: string,
  exportInfo?: DiskTransfer['exportInfo']
) {
  const fileId = randomUUID(),
    store = transfers(),
    expires = Date.now() + lifetime
  store.files.set(fileId, {
    path,
    sha256,
    size: statSync(path).size,
    mime,
    profile,
    kind,
    expires,
    exportInfo
  })
  setTimeout(() => {
    const file = store.files.get(fileId)
    store.files.delete(fileId)
    if (file) rmSync(file.path, { force: true })
  }, lifetime).unref()
  return { fileId, expires }
}

// Exports can be downloaded repeatedly and archived until released or expired.
export function exportedFile(fileId: string, profile: Profile) {
  const file = owned(fileId, profile, 'download')
  if (!file?.exportInfo) throw Error(m.app_submission_proof_failed())
  checkExportAccess(file.exportInfo.projectId, file.exportInfo.pageIds)
  return { path: file.path, info: file.exportInfo }
}

export async function stageDownload(
  path: string,
  mime: string,
  profile: Profile,
  metadata?: ExportMetadata,
  expectedHash?: string
) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash, { signal: operationSignal() })
  const sha256 = hash.digest('hex')
  if (expectedHash && sha256 !== expectedHash) throw Error(m.app_render_file_check_failed())
  if (metadata) {
    checkExportAccess(metadata.projectId, metadata.pageIds)
    if (transfers().files.size >= maxTransfers) throw Error(m.export_storage_full())
  }
  operationSignal()?.throwIfAborted()
  const info = metadata && { ...metadata, proof: signExportDigest(metadata, sha256) }
  const { fileId, expires } = register(path, mime, profile, 'download', sha256, info)
  return {
    fileId,
    expires,
    mime,
    size: statSync(path).size,
    sha256,
    download: workspaceUrl('/api/files/' + fileId, workspaceId())
  }
}

function owned(fileId: string, profile: Profile, kind: DiskTransfer['kind']) {
  const file = transfers().files.get(fileId)
  if (!file || file.kind !== kind || file.expires <= Date.now()) return
  if (file.profile === 'management' && profile !== 'management') return
  return file
}

// Chunk clients retry offsets and explicitly release the handle after the last chunk.
export function readDiskChunk(fileId: string, offset: number, length: number, profile: Profile) {
  const file = owned(fileId, profile, 'download')
  if (!file) return
  if (file.exportInfo) checkExportAccess(file.exportInfo.projectId, file.exportInfo.pageIds)
  if (offset > file.size) throw Error('Invalid chunk range')
  const chunk = Buffer.alloc(Math.min(length, file.size - offset))
  const fd = openSync(file.path, 'r')
  try {
    let done = 0
    while (done < chunk.length) {
      const n = readSync(fd, chunk, done, chunk.length - done, offset + done)
      if (!n) throw Error('Incomplete download')
      done += n
    }
    return { chunk, size: file.size, mime: file.mime, sha256: file.sha256 }
  } finally {
    closeSync(fd)
  }
}

export function discardTransfer(fileId: string, profile: Profile) {
  if (!owned(fileId, profile, 'download') && !owned(fileId, profile, 'upload')) return false
  remove(fileId)
  return true
}

/** Keep temporary exports for retries and submission. Backups remain single-use. */
export function serveDownload(fileId: string, profile: Profile): Response | undefined {
  const file = owned(fileId, profile, 'download')
  if (!file) return
  if (file.exportInfo) checkExportAccess(file.exportInfo.projectId, file.exportInfo.pageIds)
  else transfers().files.delete(fileId)
  const stream = createReadStream(file.path)
  if (!file.exportInfo) stream.once('close', () => rmSync(file.path, { force: true }))
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(file.size),
      'Content-Disposition': 'attachment',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  })
}

/** Write a request body to disk without buffering it; rejects a body shorter or longer than declared. */
export async function receiveUpload(body: ReadableStream<Uint8Array>, length: number, profile: Profile) {
  const path = transferPath(),
    hash = createHash('sha256')
  let received = 0
  try {
    await pipeline(
      Readable.fromWeb(body as never),
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length
          if (received > length) return done(Error('Upload longer than declared'))
          hash.update(chunk)
          done(null, chunk)
        }
      }),
      createWriteStream(path, { flags: 'wx', mode: 0o600 })
    )
    if (received !== length) throw Error('Upload shorter than declared')
  } catch (error) {
    rmSync(path, { force: true })
    throw error
  }
  const mime = 'application/octet-stream'
  const sha256 = hash.digest('hex')
  return { ...register(path, mime, profile, 'upload', sha256), mime, size: received, sha256 }
}

/** Path of an uploaded file for a command that consumes it; call `releaseUpload` afterwards. */
export function uploadedPath(fileId: string, profile: Profile) {
  return owned(fileId, profile, 'upload')?.path
}
export const releaseUpload = remove
