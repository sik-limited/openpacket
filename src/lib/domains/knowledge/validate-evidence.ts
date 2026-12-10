import { m } from '#lib/paraglide/messages.js'
import type { Evidence } from './evidence.ts'
export function evidenceIssues(item: Evidence): string[] {
  const errors: string[] = []
  if (!item.id.trim()) errors.push(m.app_evidence_id_required())
  if (!item.claim.trim()) errors.push(m.app_claim_required())
  if (!item.source.pageId.trim() || !item.source.version.trim()) errors.push(m.app_source_required())
  if (!item.visibility) errors.push(m.app_check_visibility())
  if (
    item.source.kind === 'page' &&
    (!Number.isSafeInteger(item.source.start) ||
      !Number.isSafeInteger(item.source.end) ||
      item.source.start < 0 ||
      item.source.end <= item.source.start)
  )
    errors.push(m.app_check_location())
  if (item.source.kind === 'file' && !item.source.path.trim()) errors.push(m.app_file_path_required())
  if (item.source.kind === 'url') {
    try {
      const url = new URL(item.source.url)
      if (!['https:', 'http:'].includes(url.protocol)) throw Error()
    } catch {
      errors.push(m.app_http_required())
    }
  }
  return errors
}
