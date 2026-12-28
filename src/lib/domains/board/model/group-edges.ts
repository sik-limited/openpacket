import type { Project } from '../../../types'

type Orders = Pick<Project, 'order'> & Partial<Pick<Project, 'slideGroups' | 'activeGroupId'>>
export type GroupEdge = { from: string; to: string; active: boolean }

// Only show alternative routes through slides outside the current order.
// Reordering the same slides in another group must not draw a web of shortcuts.
export function groupEdges(project: Orders, representatives = new Map<string, string>()) {
  const included = new Set(project.order)
  const edges = new Map<string, GroupEdge>()
  function connect(order: string[], active: boolean) {
    for (let i = 1; i < order.length; i++) {
      const a = order[i - 1],
        b = order[i]
      if (!active && included.has(a) && included.has(b)) continue
      const from = representatives.get(a) ?? a,
        to = representatives.get(b) ?? b
      if (from !== to) edges.set(from + ':' + to, { from, to, active })
    }
  }
  const groups = new Map(project.slideGroups?.map((group) => [group.id, group]))
  for (const group of groups.values()) {
    const last = group.order.at(-1)
    if (!last) continue
    for (const id of group.nextGroupIds ?? []) {
      const first = groups.get(id)?.order[0]
      if (first) connect([last, first], group.id === project.activeGroupId)
    }
  }
  for (const slideGroup of groups.values()) {
    if (slideGroup.id !== project.activeGroupId) connect(slideGroup.order, false)
  }
  connect(project.order, true)
  return [...edges.values()]
}

export type SubmissionEdge = { from: string; to: string; exit?: string; enter?: string }

// A submission has exactly one reading order. Library links describe possible
// branches for auto-layout, not the path through a particular submission.
export function submissionEdges(
  sections: { id?: string; order: string[] }[],
  representatives = new Map<string, string>()
) {
  const edges: SubmissionEdge[] = []
  let from: string | undefined
  let group: string | undefined
  for (const { id, order } of sections) {
    for (const pageId of order) {
      const to = representatives.get(pageId) ?? pageId
      if (from && from !== to) {
        edges.push(group === id ? { from, to } : { from, to, exit: group, enter: id })
      }
      from = to
      group = id
    }
  }
  return edges
}
