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
  for (const slideGroup of project.slideGroups ?? []) {
    if (slideGroup.id !== project.activeGroupId) connect(slideGroup.order, false)
  }
  connect(project.order, true)
  return [...edges.values()]
}
