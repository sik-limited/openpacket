import type { Card, Project } from '../../../types'
import { artboardSize } from '../../../page-format.ts'
export type Arrangement = 'left' | 'right' | 'top' | 'bottom' | 'horizontal' | 'vertical'
// Every group must contain either all the targets or none of them. This also
// distinguishes shared slides from slides that belong to no group.
export function sameGroupMembership(groups: Project['slideGroups'], ids: ReadonlySet<string>) {
  return groups.every(({ order }) => {
    let count = 0
    for (const id of order) if (ids.has(id)) count++
    return count === 0 || count === ids.size
  })
}

export function selectionPositions(
  cards: Card[],
  collapsedStacks: NonNullable<Project['stacks']>,
  action: Arrangement,
  project?: Partial<Pick<Project, 'type' | 'pageSize'>>
) {
  if (!cards.length || cards.some((c) => c.locked)) return []
  const result = cards.map((c) => ({ ...c }))
  const units: Card[][] = []
  const processed = new Set<string>()
  for (const card of result) {
    if (processed.has(card.id)) continue
    const stack = collapsedStacks.find((g) => g.pageIds.includes(card.id))
    const representative = stack?.pageIds[0]
    const members = stack ? result.filter((c) => stack.pageIds.includes(c.id)) : [card]
    members.forEach((member) => processed.add(member.id))
    // Place the representative first, so the visible stack card determines alignment.
    if (stack) members.sort((a, b) => Number(b.id === representative) - Number(a.id === representative))
    units.push(members)
  }
  const dimensions = new Map(units.map(([card]) => [card.id, artboardSize(project, card)]))
  if (action === 'left' || action === 'right' || action === 'top' || action === 'bottom') {
    const key = action === 'left' || action === 'right' ? 'x' : 'y'
    const far = action === 'right' || action === 'bottom'
    const measure = key === 'x' ? 'width' : 'height'
    const edges = units.map(([card]) => card[key] + (far ? dimensions.get(card.id)![measure] : 0))
    const value = far ? Math.max(...edges) : Math.min(...edges)
    for (const [i, unit] of units.entries()) {
      const delta = value - edges[i]
      for (const card of unit) card[key] += delta
    }
  } else if (action === 'horizontal' || action === 'vertical') {
    if (units.length < 3) return []
    const key = action === 'horizontal' ? 'x' : 'y'
    const measure = key === 'x' ? 'width' : 'height'
    units.sort((a, b) => a[0][key] - b[0][key])
    const lengths = units.map(([card]) => dimensions.get(card.id)![measure])
    const first = units[0][0][key]
    const last = units.at(-1)![0][key] + lengths.at(-1)!
    const gap = (last - first - lengths.reduce((sum, length) => sum + length, 0)) / (units.length - 1)
    let position = first
    units.forEach((unit, i) => {
      const delta = Math.round(position) - unit[0][key]
      for (const card of unit) card[key] += delta
      position += lengths[i] + gap
    })
  }
  return result.map(({ id, x, y }) => ({ pageId: id, x, y }))
}
