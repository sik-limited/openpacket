import { compareClaims, type Claim } from '../../../domains/review/consistency.ts'
import type { Graph, Reference } from './graph.ts'
import { checkMetricEvidence, normalizeMetricText, type MetricFailure } from '../knowledge/metric-evidence.ts'

type CitationIssue = {
  kind: 'conflicting_outcomes' | 'measurement_context_unresolved' | 'outcome_unverified'
  pageIds: string[]
  citationIds: string[]
  reason?: MetricFailure | 'page_quote_required'
}
type Issue = CitationIssue | {
  kind: 'ambiguous_case'
  cases: { caseId: string; pageIds: string[]; citationIds: string[] }[]
}

function issue(kind: CitationIssue['kind'], sources: { id: string; pageId: string }[]): CitationIssue {
  return {
    kind,
    pageIds: [...new Set(sources.map(({ pageId }) => pageId))],
    citationIds: [...new Set(sources.map(({ id }) => id))]
  }
}

export function assess(
  graph: Graph,
  query: string,
  selectedIds: Set<string>,
  coverage: { citationIds: string[] }[]
) {
  const phrase = normalizeMetricText(query)
  const issues: Issue[] = []
  const titles = new Map<string, Reference[]>()
  const metrics = new Map<string, Claim[]>()
  for (const { article, references } of graph.nodes.values()) {
    const title = normalizeMetricText(article.title)
    if (title.length >= 2 && phrase.includes(title))
      titles.set(title, [
        ...(titles.get(title) ?? []),
        ...references.filter((ref) => ref.citation.quote && ref.outcome?.caseId)
      ])
    for (const reference of references) {
      const { citation, outcome } = reference
      if (!outcome) continue
      if (!citation.quote) {
        if (selectedIds.has(citation.id))
          issues.push({ ...issue('outcome_unverified', [citation]), reason: 'page_quote_required' })
        continue
      }
      const result = checkMetricEvidence(citation.id, citation.pageId, citation.quote, outcome)
      if (!result.ok) {
        if (selectedIds.has(citation.id))
          issues.push({ ...issue('outcome_unverified', [citation]), reason: result.reason })
        continue
      }
      const { claim } = result
      const key = JSON.stringify([claim.caseId, claim.metric])
      const group = metrics.get(key) ?? []
      group.push(claim)
      metrics.set(key, group)
    }
  }

  for (const entries of titles.values()) {
    const cases = new Map<string, Reference[]>()
    for (const entry of entries) {
      const caseId = entry.citation.caseId
      if (!caseId) continue
      const group = cases.get(caseId) ?? []
      group.push(entry)
      cases.set(caseId, group)
    }
    if (cases.size < 2 || new Set(entries.map((entry) => entry.citation.pageId)).size < 2) continue
    issues.push({
      kind: 'ambiguous_case',
      cases: [...cases].map(([caseId, group]) => ({
        caseId,
        pageIds: [...new Set(group.map(({ citation }) => citation.pageId))],
        citationIds: group.map(({ citation }) => citation.id)
      }))
    })
  }
  for (const group of metrics.values()) {
    if (!group.some(({ id, metric }) => selectedIds.has(id) || phrase.includes(metric))) continue
    const distinct = new Map<string, Claim>()
    for (const claim of group) {
      const key = JSON.stringify([
        claim.original,
        claim.unit,
        claim.value,
        claim.target,
        claim.period,
        claim.baseline
      ])
      if (!distinct.has(key) || selectedIds.has(claim.id)) distinct.set(key, claim)
    }
    const conflicts = new Map<string, Claim>()
    const reviews = new Map<string, Claim>()
    for (const { kind, left, right } of compareClaims([...distinct.values()])) {
      const affected = kind === 'conflict' ? conflicts : reviews
      affected.set(left.id, left)
      affected.set(right.id, right)
    }
    if (conflicts.size) issues.push(issue('conflicting_outcomes', [...conflicts.values()]))
    if (reviews.size) issues.push(issue('measurement_context_unresolved', [...reviews.values()]))
  }

  const status = issues.length
    ? 'needs_clarification'
    : coverage.some(({ citationIds }) => !citationIds.length)
      ? 'insufficient_evidence'
      : 'grounded_matches'
  return { status, issues } as const
}
