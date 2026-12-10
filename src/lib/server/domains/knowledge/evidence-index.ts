import { statSync } from 'node:fs'
import { workspaceFileAllowed } from '../../workspace.ts'
import type { Evidence } from '../../../domains/knowledge/evidence'

export function fileEvidenceStatus(path: string): 'available' | 'unavailable' | 'blocked' {
  if (!workspaceFileAllowed(path)) return 'blocked'
  try {
    const file = statSync(path, { throwIfNoEntry: false })
    if (!file?.isFile()) return 'unavailable'
    return file.nlink === 1 ? 'available' : 'blocked'
  } catch {
    return 'unavailable'
  }
}

export function fileEvidenceAvailable(path: string) {
  return fileEvidenceStatus(path) === 'available'
}

/** File and URL checks have distinct timestamps; URL checks are explicit and never fetch automatically. */
export async function checkFileEvidence(item: Evidence, now = new Date()): Promise<Evidence> {
  if (item.source.kind !== 'file') return item
  const available = fileEvidenceAvailable(item.source.path)
  return { ...item, source: { ...item.source, available, checkedAt: now.toISOString() } }
}
export function recordUrlCheck(item: Evidence, available: boolean, now = new Date()): Evidence {
  if (item.source.kind !== 'url') return item
  return { ...item, source: { ...item.source, available, checkedAt: now.toISOString() } }
}
