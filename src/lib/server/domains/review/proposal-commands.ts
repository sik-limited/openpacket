import { m } from '#lib/paraglide/messages.js'
import { prepareSelection } from '../../../domains/review/proposal.ts'
import type { Card, Project, Slide, Source } from '../../../types.ts'

export type ReviewOperation = { op: string; [key: string]: unknown }
export type ProposedChangeInput = {
  id: string
  pageId: string
  expectedVersion: number
  dependsOn: string[]
  title?: string
  notes?: string
  operations?: ReviewOperation[]
}
export type ProposalCommandsDependencies = {
  card: (project: Project, id: string) => Card
  source: (version: number) => Slide
  store: (projectId: string, pageId: string, slide: Slide) => number
  applyOperations: (source: Slide, operations: ReviewOperation[]) => Source
  createId: () => string
  conflict: (message: string) => Error
}
/** These functions mutate only the supplied project and call injected storage. The caller owns
 * the transaction, revision check, checkpoint and SSE notification; failures must roll back all writes.
 */
export function createChangeProposal(
  project: Project,
  changes: ProposedChangeInput[],
  deps: ProposalCommandsDependencies
) {
  const ids = new Set(changes.map((change) => change.id))
  if (ids.size !== changes.length || new Set(changes.map((change) => change.pageId)).size !== changes.length)
    throw Error(m.app_review_duplicate_proposal_items())
  for (const change of changes) {
    const card = deps.card(project, change.pageId)
    if (card.version !== change.expectedVersion)
      throw deps.conflict(m.app_review_slide_version_changed({ id: card.id }))
    if (
      new Set(change.dependsOn).size !== change.dependsOn.length ||
      change.dependsOn.some((id) => !ids.has(id) || id === change.id)
    )
      throw Error(m.app_review_invalid_dependencies({ id: change.id }))
    const slide = deps.source(card.version)
    if (change.operations?.length) deps.applyOperations(slide, change.operations)
  }
  const proposal = {
    id: deps.createId(),
    projectId: project.id,
    expectedRevision: project.revision + 1,
    changes: changes.map(({ id, pageId, expectedVersion, dependsOn, ...payload }) => ({
      id,
      pageId,
      expectedVersion: String(expectedVersion),
      dependsOn,
      payload
    }))
  }
  ;(project.proposals ??= []).push(proposal)
  return { label: m.app_review_proposal_requested(), proposalId: proposal.id }
}
export function prepareProposalEdit(
  project: Project,
  proposalId: string,
  changeIds: string[] | undefined,
  deps: Pick<ProposalCommandsDependencies, 'card' | 'source' | 'applyOperations' | 'conflict'>
) {
  const proposal = project.proposals?.find((item) => item.id === proposalId)
  if (!proposal || proposal.applied) throw Error(m.app_review_no_pending_proposal())
  const plan = prepareSelection(proposal, changeIds ?? proposal.changes.map(({ id }) => id), {
    revision: project.revision,
    versions: Object.fromEntries(project.pages.map((item) => [item.id, String(item.version)]))
  })
  if (!plan.ok)
    throw deps.conflict(`${plan.reason}${plan.conflicts.length ? ': ' + plan.conflicts.join(', ') : ''}`)
  const changes = plan.changes.map((change) => {
    const card = deps.card(project, change.pageId),
      old = deps.source(card.version)
    const payload = change.payload as { title?: string; notes?: string; operations?: ReviewOperation[] }
    const document = payload.operations?.length ? deps.applyOperations(old, payload.operations) : old
    const next = { ...old, ...document, title: payload.title ?? old.title, notes: payload.notes ?? old.notes }
    return { card, old, next }
  })
  return { proposal, changes }
}

export function applyChangeProposal(
  project: Project,
  proposalId: string,
  changeIds: string[],
  deps: ProposalCommandsDependencies
) {
  const { proposal, changes } = prepareProposalEdit(project, proposalId, changeIds, deps)
  for (const { card, old, next } of changes) {
    if (JSON.stringify(old) !== JSON.stringify(next)) {
      card.title = next.title
      card.version = deps.store(project.id, card.id, next)
    }
  }
  proposal.applied = [...changeIds]
  return {
    label: m.app_review_approved_count({ count: changes.length }),
    appliedCount: changes.length
  }
}
