import { dualRoleEvidence, passages, type Passage } from '../../../domains/knowledge/experience.ts'
import type { Graph } from './graph.ts'

// A common title or a deck membership does not establish that two slides concern the same work.
export function roleResults(
  graph: Graph,
  query: string,
  limit: number,
  read: (version: number) => string,
  citationLimit = limit * 2
) {
  const matches: { pageId: string; caseId?: string; proofs: Passage[] }[] = []
  const byCase = new Map<string, Passage[]>()
  for (const [pageId, node] of graph.nodes) {
    const items = passages(pageId, node.version, read(node.version))
    const joint = dualRoleEvidence(items)
    const caseId = node.cases.size === 1 ? [...node.cases][0] : undefined
    if (joint) matches.push({ pageId, caseId, proofs: [joint] })
    else if (caseId) {
      if (!byCase.has(caseId)) byCase.set(caseId, [])
      byCase.get(caseId)!.push(...items.filter((p) => p.attribution === 'performed' && p.roles.length))
    }
  }
  for (const [caseId, items] of byCase) {
    const design = items.find((p) => p.roles.includes('design'))
    const dev = items.find((p) => p.roles.includes('development'))
    if (design && dev) matches.push({ pageId: design.pageId, caseId, proofs: [design, dev] })
  }
  let remaining = citationLimit
  const hits = matches
    .slice(0, limit)
    .filter(({ proofs }) => {
      if (proofs.length > remaining) return false
      remaining -= proofs.length
      return true
    })
    .map(({ pageId, proofs, caseId }) => {
      const { version, article } = graph.nodes.get(pageId)!
      const roleEvidence = proofs.map((p) => ({
        ...p,
        id: ['role', p.pageId, p.version, p.location.start, p.location.end].join(':')
      }))
      const citations = roleEvidence
        .filter((p) => p.pageId === pageId)
        .map(({ id, quote, location }) => ({
          id,
          kind: 'role',
          claim: quote,
          sourceKind: 'page',
          quote,
          location,
          caseId
        }))
      return {
        id: pageId,
        title: article.title,
        version,
        caseId,
        channels: ['experience'],
        excerpt: proofs[0].quote,
        citations,
        roleEvidence
      }
    })
  // Match IDs refer to source ranges in this result only. They never enter project.evidence.
  const citationIds = hits.flatMap((hit) => hit.roleEvidence.map((p) => p.id))
  return {
    hits,
    coverage: [{ query, citationIds }],
    assessment: { status: hits.length ? 'grounded_matches' : 'insufficient_evidence', issues: [] },
    experience: { kind: 'design_and_development', matches: hits.length }
  }
}
