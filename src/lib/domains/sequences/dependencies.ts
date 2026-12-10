import { m } from '#lib/paraglide/messages.js'
import type { OrderRules, PageDependencies, Project } from '../../types'

export type DependencyIssue = {
  kind: 'missing' | 'order' | 'excluded' | 'companion'
  pageId: string
  relatedId: string
}

/** Validate the graph independently of any particular presentation. */
export function validateDependencyGraph(p: Project, dependencies: Record<string, PageDependencies>) {
  const known = new Set(p.pages.map((page) => page.id))
  const incoming = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const id of known) incoming.set(id, 0)
  for (const [pageId, relation] of Object.entries(dependencies)) {
    if (!known.has(pageId)) throw Error(m.app_relation_missing({ id: pageId }))
    const all = [...relation.requires, ...relation.companions]
    if (new Set(all).size !== all.length) throw Error(m.app_relation_duplicate({ id: pageId }))
    for (const id of all) {
      if (!known.has(id)) throw Error(m.app_relation_missing({ id }))
      if (id === pageId) throw Error(m.app_relation_self({ id: pageId }))
    }
    for (const prerequisite of relation.requires) {
      const edges = outgoing.get(prerequisite) ?? []
      edges.push(pageId)
      outgoing.set(prerequisite, edges)
      incoming.set(pageId, incoming.get(pageId)! + 1)
    }
  }
  const ready = [...incoming].filter(([, count]) => count === 0).map(([id]) => id)
  for (let i = 0; i < ready.length; i++) {
    for (const next of outgoing.get(ready[i]) ?? []) {
      incoming.set(next, incoming.get(next)! - 1)
      if (incoming.get(next) === 0) ready.push(next)
    }
  }
  if (ready.length !== known.size) {
    const cycle = [...incoming].filter(([, count]) => count > 0).map(([id]) => id)
    throw Error(m.app_relation_cycle({ cycle: cycle.join(', ') }))
  }
}

/** Produce diagnostics without changing the candidate order or adding slides. */
export function inspectDependencies(p: Project, order: string[], rules?: OrderRules) {
  const dependencies = p.dependencies ?? {}
  const positions = new Map(order.map((id, i) => [id, i]))
  const excluded = new Set(rules?.excluded ?? [])
  const issues: DependencyIssue[] = []
  const missing = new Set<string>()
  const visited = new Set<string>()
  const queue = [...order]
  for (let i = 0; i < queue.length; i++) {
    const pageId = queue[i]
    if (visited.has(pageId)) continue
    visited.add(pageId)
    const current = positions.get(pageId)
    for (const relatedId of dependencies[pageId]?.requires ?? []) {
      const index = positions.get(relatedId)
      if (index === undefined) {
        missing.add(relatedId)
        issues.push({ kind: excluded.has(relatedId) ? 'excluded' : 'missing', pageId, relatedId })
        queue.push(relatedId)
      } else if (current !== undefined && index >= current) {
        issues.push({ kind: 'order', pageId, relatedId })
      }
    }
    if (current !== undefined) {
      for (const relatedId of dependencies[pageId]?.companions ?? []) {
        if (!positions.has(relatedId)) issues.push({ kind: 'companion', pageId, relatedId })
      }
    }
  }
  const companionIds = [
    ...new Set(issues.filter((issue) => issue.kind === 'companion').map((issue) => issue.relatedId))
  ]
  return {
    issues,
    missingRequired: [...missing],
    additionalRequiredCount: missing.size,
    missingCompanions: companionIds
  }
}

export function enforceDependencies(p: Project, order: string[], rules?: OrderRules) {
  const report = inspectDependencies(p, order, rules)
  const issue = report.issues.find((item) => item.kind !== 'companion')
  if (issue) {
    const message =
      issue.kind === 'order'
        ? m.app_prerequisite_order()
        : issue.kind === 'excluded'
          ? m.app_prerequisite_excluded()
          : m.app_prerequisite_missing()
    throw Error(`${message}: ${issue.pageId} → ${issue.relatedId}`)
  }
}
