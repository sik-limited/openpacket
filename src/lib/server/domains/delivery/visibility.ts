import type { Project } from '../../../types'
import { visibility } from '../../../domains/knowledge/evidence.ts'
export function restrictedVisibility(
  before?: 'public' | 'internal' | 'review',
  now?: 'public' | 'internal' | 'review'
) {
  if (visibility(before) === 'internal' || visibility(now) === 'internal') return 'internal' as const
  if (visibility(before) !== 'public' || visibility(now) !== 'public') return 'review' as const
  return 'public' as const
}
/** Both the exported snapshot and the current project must explicitly permit each page. */
export function outputVisibility(snapshot: Project, current: Project, pageIds: string[]) {
  const historical = new Map(snapshot.pages.map((page) => [page.id, page])),
    latest = new Map(current.pages.map((page) => [page.id, page]))
  return pageIds.flatMap((id) => {
    const before = historical.get(id),
      now = latest.get(id)
    const state = restrictedVisibility(before?.visibility, now?.visibility)
    return state !== 'public' ? [{ id, visibility: state }] : []
  })
}
