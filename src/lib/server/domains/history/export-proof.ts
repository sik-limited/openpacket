import { workspaceDirectory, workspaceId } from '../../workspace.ts'
import { m } from '#lib/paraglide/messages.js'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
export type ExportProofInput = {
  projectId: string
  compositionId?: string
  revision: number
  format: string
  pageIds: string[]
  bytes: Uint8Array
}
function secret() {
  const dir = workspaceDirectory()
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'export-proof.key')
  try {
    writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1) throw Error(m.app_export_proof_key())
  const key = readFileSync(path)
  if (key.length !== 32) throw Error(m.app_export_proof_key())
  return key
}
export type ExportMetadata = Omit<ExportProofInput, 'bytes'>
function signature(input: ExportMetadata, sha256: string) {
  return createHmac('sha256', secret())
    .update(
      JSON.stringify([
        workspaceId(),
        input.projectId,
        input.revision,
        input.format,
        input.pageIds,
        ...(input.compositionId ? [input.compositionId] : []),
        sha256
      ])
    )
    .digest()
}
export function signExportDigest(input: ExportMetadata, sha256: string) {
  return signature(input, sha256).toString('hex')
}
function signatureForBytes(input: ExportProofInput) {
  return signature(input, createHash('sha256').update(input.bytes).digest('hex'))
}
export function signExport(input: ExportProofInput) {
  return signatureForBytes(input).toString('hex')
}
export function verifyExport(input: ExportProofInput, proof: string) {
  if (!/^[a-f0-9]{64}$/.test(proof)) return false
  return timingSafeEqual(signatureForBytes(input), Buffer.from(proof, 'hex'))
}
