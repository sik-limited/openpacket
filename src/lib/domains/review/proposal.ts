import { m } from '#lib/paraglide/messages.js'
export type Change = {
  id: string
  pageId: string
  expectedVersion: string
  dependsOn: string[]
  payload: unknown
}
export type Proposal = { id: string; projectId: string; expectedRevision: number; changes: Change[] }
/** Plan only: the caller must revalidate and atomically commit within the same DB transaction. */
export function prepareSelection(
  proposal: Proposal,
  selectedIds: string[],
  actual: { revision: number; versions: Record<string, string> }
) {
  const fail = (reason: string, conflicts: string[] = []) => ({ ok: false as const, reason, conflicts })
  if (new Set(proposal.changes.map((item) => item.id)).size !== proposal.changes.length)
    return fail(m.app_proposal_duplicate())
  if (new Set(selectedIds).size !== selectedIds.length) return fail(m.app_approval_duplicate())
  const byId = new Map(proposal.changes.map((change) => [change.id, change]))
  const selected = new Set(selectedIds)
  if (!selected.size) return fail(m.app_approval_empty())
  if (selectedIds.some((id) => !byId.has(id))) return fail(m.app_approval_missing())
  const changes = selectedIds.map((id) => byId.get(id)!)
  if (new Set(changes.map((item) => item.pageId)).size !== changes.length)
    return fail(m.app_proposal_slide_duplicate())
  const missing = changes.flatMap((change) =>
    change.dependsOn.filter((id) => !selected.has(id)).map((id) => `${change.id}:${id}`)
  )
  if (missing.length) return fail(m.app_approval_prerequisite(), missing)
  const visiting = new Set<string>(),
    visited = new Set<string>()
  const cyclic = (id: string): boolean => {
    if (visiting.has(id)) return true
    if (visited.has(id)) return false
    visiting.add(id)
    if (byId.get(id)!.dependsOn.some(cyclic)) return true
    visiting.delete(id)
    visited.add(id)
    return false
  }
  if (selectedIds.some(cyclic)) return fail(m.app_proposal_cycle())
  if (proposal.expectedRevision !== actual.revision)
    return fail(
      m.app_project_outdated(),
      changes.map((change) => change.pageId)
    )
  const stale = changes
    .filter((change) => actual.versions[change.pageId] !== change.expectedVersion)
    .map((change) => change.pageId)
  if (stale.length) return fail(m.app_slide_outdated(), stale)
  // Return a detached plan so callers cannot mutate the saved proposal accidentally.
  return {
    ok: true as const,
    projectId: proposal.projectId,
    expectedRevision: proposal.expectedRevision,
    changes: structuredClone(changes)
  }
}
