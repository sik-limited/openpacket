import { m } from '#lib/paraglide/messages.js'
import type { Project } from '../../types'

const boundaryMessage = m.app_group_boundary

export function sequenceState(p: Project, groupId: string | null = p.activeGroupId ?? null) {
  const slideGroup = groupId ? p.slideGroups.find((group) => group.id === groupId) : undefined
  if (groupId && !slideGroup) throw Error(m.app_group_missing())
  const active = groupId === (p.activeGroupId ?? null)
  const order = active ? p.order : (slideGroup?.order ?? p.baseOrder ?? p.order)
  return { slideGroup, order, rules: slideGroup ? slideGroup.rules : p.defaultRules }
}

export function setSequenceOrder(
  p: Project,
  group: Project['slideGroups'][number] | undefined,
  order: string[]
) {
  if (group) group.order = order
  else if (p.activeGroupId) p.baseOrder = order
  if (group?.id === p.activeGroupId) p.order = order
}

// Shared junctions separate independent branches. A copy with exactly the same
// members is an alternative order, not a new branch.
export function orderZones(p: Project) {
  const zones = new Map<string, string>()
  const owners = new Map<string, string>()
  const known = new Set<string>()
  for (const group of p.slideGroups) {
    const key = [...group.order].sort().join(':')
    if (known.has(key)) continue
    known.add(key)
    for (const id of group.order) owners.set(id, owners.has(id) ? 'shared' : group.id)
  }
  const branches = new Set(owners.values())
  branches.delete('shared')
  if (branches.size > 1 || (!p.activeGroupId && branches.size === 1)) {
    for (const [id, owner] of owners) zones.set(id, owner === 'shared' ? 'junction:' + id : owner)
  }
  for (const stack of p.stacks ?? []) {
    for (const id of stack.pageIds) zones.set(id, (zones.get(id) ?? '') + ':' + stack.id)
  }
  return zones
}

// A shared opening and closing sequence belongs outside the editable branch.
export function insertionRange(p: Project, zones = orderZones(p)) {
  let first = 0,
    end = p.order.length
  if (p.activeGroupId) {
    while (first < end && zones.get(p.order[first])?.startsWith('junction:')) first++
    while (end > first && zones.get(p.order[end - 1])?.startsWith('junction:')) end--
    if (first === end) first = 0
  }
  return { first, end }
}

export function moveRanges(p: Project, zones = orderZones(p)) {
  const ranges = new Map<string, { first: number; last: number }>()
  let run = { first: 0, last: 0 }
  for (const [i, id] of p.order.entries()) {
    if (i && zones.get(id) !== zones.get(p.order[i - 1])) run = { first: i, last: i }
    run.last = i
    ranges.set(id, run)
  }
  return ranges
}

// Removing a middle member must leave one consecutive run, even when the
// stack is folded and the canvas only draws its representative.
export function unstackOrder(p: Project, pageIds: string[], pageId: string) {
  const members = new Set(pageIds)
  const index = p.order.indexOf(pageId)
  if (index < 1 || !members.has(p.order[index - 1]) || !members.has(p.order[index + 1])) return p.order
  let end = index
  while (end + 1 < p.order.length && members.has(p.order[end + 1])) end++
  const next = [...p.order]
  next.splice(index, 1)
  next.splice(end, 0, pageId)
  assertGroupOrder(p, next)
  return next
}

export function assertGroupOrder(p: Project, next: string[]) {
  const retained = new Set(next)
  const before = p.order.filter((id) => retained.has(id))
  const positions = new Set(before)
  const after = next.filter((id) => positions.has(id))
  const zones = orderZones(p)
  const ranges = moveRanges({ ...p, order: before }, zones)
  for (const [i, id] of after.entries()) {
    const range = ranges.get(id)!
    if (i < range.first || i > range.last) throw Error(boundaryMessage())
  }
  if (next.length === before.length) return
  const { first, end: branchEnd } = insertionRange({ ...p, order: before }, zones)
  // Check gaps relative to the retained slides, even in a multi-page insertion.
  let gap = 0
  for (const id of next) {
    if (positions.has(id)) gap++
    else if (!zones.has(id) && (gap < first || gap > branchEnd)) throw Error(boundaryMessage())
  }
  // A newly included page must not split a stack or an existing branch.
  const stackIds = new Map(p.stacks?.flatMap((stack) => stack.pageIds.map((id) => [id, stack.id] as const)))
  for (let i = 1; i < next.length - 1; i++) {
    if (positions.has(next[i])) continue
    const left = next[i - 1]
    let end = i
    while (end < next.length && !positions.has(next[end])) end++
    if (end === next.length) break
    const right = next[end]
    const stack = stackIds.get(left)
    const branch = zones.get(left)
    for (; i < end; i++) {
      if (stack && stack === stackIds.get(right) && stackIds.get(next[i]) !== stack)
        throw Error(m.app_stack_boundary())
      if (branch && branch === zones.get(right) && zones.has(next[i]) && zones.get(next[i]) !== branch)
        throw Error(boundaryMessage())
    }
  }
}

// Reuse the exact board slots. Locked nodes and folded stacks stay put.
export function followOrder(p: Project, order: string[]) {
  const byId = new Map(p.pages.map((card) => [card.id, card]))
  const stacked = new Set(p.stacks?.filter((s) => s.collapsed).flatMap((s) => s.pageIds))
  const movable = (id: string) => !byId.get(id)?.locked && !stacked.has(id)
  const slots = p.order.filter(movable).map((id) => {
    const { x, y } = byId.get(id)!
    return { x, y }
  })
  order.filter(movable).forEach((id, i) => {
    const card = byId.get(id)!
    const slot = slots[i]
    if (slot.x !== card.x || slot.y !== card.y) Object.assign(card, slot, { pinned: true })
  })
}
