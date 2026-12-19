import { workspaceUrl } from '../../workspace-url.ts'
import { workspaceLocal, workspaceId } from '../workspace.ts'
import { MAX_TRANSFER_BYTES } from '../../commands/file-limits.ts'
import { MAX_ASSET_BYTES } from '../../domains/library/asset-formats.ts'
import { randomUUID, createHash } from 'node:crypto'
import { discardTransfer, readDiskChunk } from './disk-transfers.ts'
import type { Profile } from '../../tools'

type ExportInfo = {
  compositionId?: string
  projectId: string
  revision: number
  pageIds: string[]
  proof: string
  format: string
}
type Transfer = {
  bytes: Uint8Array
  mime: string
  expires: number
  profile: Profile
  kind: 'upload' | 'download' | 'export' | 'partial'
  hash?: string
  expectedHash?: string
  offset?: number
  proof?: ExportInfo
}
const files = workspaceLocal(() => new Map<string, Transfer>())
const lifetime = 600_000
export const uploadLimit = (profile: Profile) =>
  profile === 'management' ? MAX_TRANSFER_BYTES : MAX_ASSET_BYTES

function reserve(size: number) {
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_TRANSFER_BYTES) throw Error('Invalid file size')
  let total = size
  for (const file of files().values()) total += file.bytes.byteLength
  if (total > MAX_TRANSFER_BYTES || files().size >= 128) throw Error('Temporary file storage is full')
  const fileId = randomUUID()
  setTimeout(() => files().delete(fileId), lifetime).unref()
  return { fileId, expires: Date.now() + lifetime }
}

export function stage(
  bytes: Uint8Array,
  mime: string,
  profile: Profile,
  kind: Transfer['kind'],
  proof?: ExportInfo
) {
  const { fileId, expires } = reserve(bytes.byteLength)
  const hash = createHash('sha256').update(bytes).digest('hex')
  files().set(fileId, { bytes, mime, profile, kind, expires, proof, hash })
  return {
    fileId,
    expires,
    mime,
    size: bytes.byteLength,
    sha256: hash,
    download: kind === 'upload' ? undefined : workspaceUrl('/api/files/' + fileId, workspaceId())
  }
}
export function resolveFile(id: string, profile: Profile) {
  const file = files().get(id)
  if (!file || file.expires <= Date.now() || (file.profile === 'management' && profile !== 'management'))
    throw Error('Unknown or expired file')
  return file
}
export function takeUpload(id: string, profile: Profile) {
  const file = resolveFile(id, profile)
  if (file.kind !== 'upload') throw Error('Expected an uploaded file')
  return file.bytes
}
export function releaseFile(id: string) {
  files().delete(id)
}

/** Chunked transfers share the same capacity and expiry as ordinary file references. */
export const CHUNK_SIZE = 256 * 1024
export function beginUpload(size: number, sha256: string, profile: Profile) {
  if (size > uploadLimit(profile)) throw Error('Invalid file size')
  const { fileId, expires } = reserve(size)
  files().set(fileId, {
    bytes: Buffer.alloc(size),
    mime: 'application/octet-stream',
    expires,
    profile,
    kind: 'partial',
    expectedHash: sha256,
    offset: 0
  })
  return { fileId, expires, size, sha256, offset: 0 }
}
export function uploadStatus(fileId: string, profile: Profile) {
  const file = resolveFile(fileId, profile)
  if (file.kind !== 'partial' && file.kind !== 'upload') throw Error('Expected an upload')
  return {
    fileId,
    expires: file.expires,
    size: file.bytes.length,
    sha256: file.expectedHash ?? file.hash!,
    offset: file.offset ?? file.bytes.length,
    complete: file.kind === 'upload'
  }
}
export function appendChunk(fileId: string, offset: number, base64: string, profile: Profile) {
  const file = resolveFile(fileId, profile)
  if (file.kind !== 'partial') throw Error('Expected an incomplete upload')
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64))
    throw Error('Invalid base64')
  const chunk = Buffer.from(base64, 'base64'),
    current = file.offset ?? 0
  if (!chunk.length || chunk.length > CHUNK_SIZE || offset < 0 || offset + chunk.length > file.bytes.length)
    throw Error('Invalid chunk size or offset')
  if (
    offset < current &&
    offset + chunk.length <= current &&
    Buffer.from(file.bytes.subarray(offset, offset + chunk.length)).equals(chunk)
  )
    return { offset: current }
  if (offset !== current) throw Error('Unexpected chunk offset')
  file.bytes.set(chunk, offset)
  file.offset = current + chunk.length
  return { offset: file.offset }
}
export function finishUpload(fileId: string, profile: Profile) {
  const file = resolveFile(fileId, profile)
  if (file.kind === 'upload')
    return { fileId, expires: file.expires, mime: file.mime, size: file.bytes.length, sha256: file.hash! }
  if (file.kind !== 'partial' || file.offset !== file.bytes.length) throw Error('Upload incomplete')
  const sha256 = createHash('sha256').update(file.bytes).digest('hex')
  if (sha256 !== file.expectedHash) {
    files().delete(fileId)
    throw Error('Upload hash mismatch')
  }
  file.kind = 'upload'
  file.hash = sha256
  delete file.offset
  delete file.expectedHash
  return { fileId, expires: file.expires, mime: file.mime, size: file.bytes.length, sha256 }
}
/** Release any temporary reference when a transfer is finished or cancelled. */
export function discardFile(fileId: string, profile: Profile) {
  if (!files().has(fileId) && discardTransfer(fileId, profile)) return { released: true }
  resolveFile(fileId, profile)
  files().delete(fileId)
  return { released: true }
}
export function readChunk(fileId: string, offset: number, length: number, profile: Profile) {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > CHUNK_SIZE
  )
    throw Error('Invalid chunk range')
  const disk = !files().has(fileId) && readDiskChunk(fileId, offset, length, profile)
  if (disk) return chunkResult(offset, disk.chunk, disk.size, disk.mime, disk.sha256)
  const file = resolveFile(fileId, profile)
  if (file.kind === 'upload' || file.kind === 'partial') throw Error('Expected a downloadable file')
  if (offset > file.bytes.length) throw Error('Invalid chunk range')
  return chunkResult(
    offset,
    file.bytes.subarray(offset, offset + length),
    file.bytes.length,
    file.mime,
    file.hash!
  )
}

function chunkResult(offset: number, chunk: Uint8Array, size: number, mime: string, sha256: string) {
  const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  const nextOffset = offset + bytes.length
  return {
    nextOffset,
    size,
    mime,
    sha256,
    chunkSha256: createHash('sha256').update(bytes).digest('hex'),
    base64: bytes.toString('base64'),
    eof: nextOffset === size
  }
}
