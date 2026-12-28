import type { Project, SlideGroup } from '../../types'

type Group = Pick<SlideGroup, 'id' | 'name'>
export type GroupRegion = { groups: Group[]; members: string[]; emptySlot?: SlideGroup['emptySlot'] }

// Groups with the same pages share a frame, including copies in a different order.
// Keep a shared cover outside the branches.
export function groupRegions(
  groups: SlideGroup[],
  pageIds: Set<string>,
  representatives: Map<string, string>
) {
  const vacancies = new Map(groups.filter((g) => g.emptySlot).map((g) => [g.id, g.emptySlot!]))
  const byMembers = new Map<string, GroupRegion>()
  const counts = new Map<string, number>()
  for (const { id, name, order } of groups) {
    const members = [...new Set(order.map((pageId) => representatives.get(pageId) ?? pageId))]
    const key = [...members].sort().join(':')
    const existing = byMembers.get(key)
    if (existing) {
      existing.groups.push({ id, name })
      continue
    }
    byMembers.set(key, { groups: [{ id, name }], members })
    for (const pageId of members) counts.set(pageId, (counts.get(pageId) ?? 0) + 1)
  }

  const regions: GroupRegion[] = []
  for (const region of byMembers.values()) {
    const exclusive = region.members.filter((id) => counts.get(id) === 1)
    if (!exclusive.length) {
      for (const g of region.groups) {
        const emptySlot = vacancies.get(g.id)
        if (emptySlot) regions.push({ groups: [g], members: [], emptySlot })
      }
      region.groups = region.groups.filter((g) => !vacancies.has(g.id))
      if (!region.groups.length) continue
    }
    const members = (exclusive.length ? exclusive : region.members).filter((id) => pageIds.has(id))
    if (!members.length) continue
    regions.push({ groups: region.groups, members })
  }
  return { regions }
}

// The board and the outline must agree on the boundaries of each branch,
// even when several slides are represented by a single folded card.
export function projectRegions(project: Pick<Project, 'pages' | 'slideGroups' | 'stacks'>) {
  const pageIds = new Set(project.pages.map((card) => card.id))
  const collapsedStacks = project.stacks?.filter((stack) => stack.collapsed) ?? []
  const representatives = new Map(
    collapsedStacks.flatMap((stack) => stack.pageIds.map((id) => [id, stack.pageIds[0]] as const))
  )
  return {
    pageIds,
    collapsedStacks,
    representatives,
    ...groupRegions(project.slideGroups, pageIds, representatives)
  }
}
export type ProjectRegions = ReturnType<typeof projectRegions>

export function railSections(
  { order, activeGroupId }: Pick<Project, 'order' | 'activeGroupId'>,
  { regions, representatives }: Pick<ProjectRegions, 'regions' | 'representatives'>
) {
  const byPage = new Map<string, Group>()
  for (const region of regions) {
    const group = activeGroupId ? region.groups.find((g) => g.id === activeGroupId) : region.groups[0]
    if (!group) continue
    for (const id of region.members) byPage.set(id, group)
  }
  // Keep the original index for drag targets and insertion buttons. A shared
  // slide in the middle splits a branch into two separate visual runs.
  const sections: { group?: Group; start: number; ids: string[] }[] = []
  for (const [index, id] of order.entries()) {
    const group = byPage.get(representatives.get(id) ?? id)
    const last = sections.at(-1)
    if (!last || last.group !== group) sections.push({ group, start: index, ids: [id] })
    else last.ids.push(id)
  }
  return sections
}
