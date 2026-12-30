import { m } from '#lib/paraglide/messages.js'
import type { Card, Project, SlideGroup } from '../../../types'
import { enforceDependencies } from '../../sequences/dependencies.ts'
import { validateOrder } from '../../sequences/constraints.ts'
import { artboardSize } from '../../../page-format.ts'

export type GroupDrop = { pageId: string; targetGroupId: string; index: number }
type Point = Pick<Card, 'x' | 'y'>
type FormatContext = Partial<Pick<Project, 'type' | 'pageSize'>>

export function verticalLane(cards: Point[]) {
  let score = 0
  for (let i = 1; i < cards.length; i++) {
    const dx = Math.abs(cards[i].x - cards[i - 1].x),
      dy = Math.abs(cards[i].y - cards[i - 1].y)
    if (dy > dx) score++
    else if (dx > dy) score--
  }
  return score > 0
}

// Hit testing stays on the original slots while the preview opens a space.
export function insertionAt(order: string[], cards: Card[], point: Point, vertical: boolean, project?: FormatContext) {
  let best = Infinity,
    index = 0
  for (const [i, card] of cards.entries()) {
    const { width, height } = artboardSize(project, card)
    const dx = point.x - card.x - width / 2,
      dy = point.y - card.y - height / 2
    const distance = dx * dx + dy * dy
    if (distance >= best) continue
    best = distance
    index = i
  }
  const card = cards[index]
  const { width, height } = artboardSize(project, card)
  const after = vertical ? point.y >= card.y + height / 2 : point.x >= card.x + width / 2
  return order.indexOf(card.id) + Number(after)
}

function validateGroup(p: Project, group: SlideGroup, order: string[]) {
  if (!order.length) throw Error(m.app_group_minimum())
  if (order.length > 5000) throw Error(m.app_group_maximum())
  validateOrder(p, order, group.rules)
  enforceDependencies(p, order, group.rules)
}

// Both the drag preview and the SQLite transaction compute the same placement.
// Only the slide ID and insertion index cross the network, never client coordinates.
export function transferGroupPage(p: Project, { pageId, targetGroupId, index }: GroupDrop): Project {
  const target = p.slideGroups.find((g) => g.id === targetGroupId)
  if (!target) throw Error(m.app_group_missing())
  const owners = p.slideGroups.filter((g) => g.order.includes(pageId))
  if (owners.length > 1) throw Error(m.app_shared_slide())
  const source = owners[0]
  if (source === target) throw Error(m.app_already_in_group())
  const cards = new Map(p.pages.map((c) => [c.id, c]))
  const moving = cards.get(pageId)
  if (!moving || moving.locked) throw Error(m.app_slide_immovable())
  const stacks = new Map(p.stacks?.flatMap((s) => s.pageIds.map((id) => [id, s] as const)))
  if (stacks.has(pageId)) throw Error(m.app_unstack_first())
  const previousStack = stacks.get(target.order[index - 1])
  if (previousStack && previousStack === stacks.get(target.order[index])) throw Error(m.app_stack_gap())

  const counts = new Map<string, number>()
  for (const group of p.slideGroups) for (const id of group.order) counts.set(id, (counts.get(id) ?? 0) + 1)
  const exclusive = (group: SlideGroup) => group.order.filter((id) => counts.get(id) === 1)
  const ids = exclusive(target)
  const empty = !ids.length && target.emptySlot
  if (!ids.length && !empty) throw Error(m.app_groups_overlap())
  const before = target.order[index - 1],
    after = target.order[index]
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index > target.order.length ||
    (empty ? index !== empty.index : !ids.includes(before) && !ids.includes(after))
  )
    throw Error(m.app_choose_group_slot())
  const order = [...target.order]
  order.splice(index, 0, pageId)
  validateGroup(p, target, order)
  const groups = p.slideGroups.map((g) => ({ ...g }))
  const destination = groups.find((g) => g.id === targetGroupId)!
  destination.order = order
  delete destination.emptySlot

  const slots = new Map<string, Point>()
  function put(id: string, { x, y }: Point) {
    const card = cards.get(id)!
    if (card.x === x && card.y === y) return
    if (card.locked) throw Error(m.app_locked_in_way())
    if (Math.max(Math.abs(x), Math.abs(y)) > 1e6) throw Error(m.app_outside_canvas())
    slots.set(id, { x, y })
  }
  if (source) {
    const original = groups.find((g) => g.id === source.id)!
    original.order = source.order.filter((id) => id !== pageId)
    validateGroup(p, source, original.order)
    closeGap(source, original, exclusive(source), moving, cards, put)
  }

  if (empty) put(pageId, empty)
  else {
    // Reuse the existing slots, including wrapped rows. Only grow the final row.
    const lane = ids.map((id) => cards.get(id)!)
    const vertical = verticalLane(lane.length > 1 ? lane : target.order.map((id) => cards.get(id)!))
    const axis = vertical ? 'y' : 'x'
    const cross = vertical ? 'x' : 'y'
    const extent = (card: Card) => laneExtent(p, vertical, card)
    const last = lane.at(-1)!
    const gaps = lane
      .slice(1)
      .map((c, i) => c[axis] - lane[i][axis] - extent(lane[i]))
      .filter((gap, i) => gap >= 8 && gap <= extent(lane[i]))
    const gap = gaps.length ? Math.min(...gaps) : 72
    const first = lane[0]
    const straight = lane.every(
      (c, i) => Math.abs(c[cross] - first[cross]) < 4 && (!i || c[axis] > lane[i - 1][axis])
    )
    const expanded = [...ids]
    expanded.splice(ids.includes(after) ? ids.indexOf(after) : ids.indexOf(before) + 1, 0, pageId)
    const endSlot = { ...last, [axis]: last[axis] + extent(last) + gap }
    let along = first[axis]
    expanded.forEach((id, i) => {
      put(id, straight ? { ...first, [axis]: along } : (lane[i] ?? endSlot))
      along += extent(cards.get(id)!) + gap
    })

    shiftJoin(p, groups, target, last, vertical, cards, slots, put)
  }

  const pages = p.pages.map((c) => (slots.has(c.id) ? { ...c, ...slots.get(c.id)!, pinned: true } : c))
  if (hasMovedOverlap(p, pages, slots)) throw Error(m.app_slide_overlap())
  return {
    ...p,
    pages,
    slideGroups: groups,
    baseOrder: p.activeGroupId ? p.baseOrder : p.order,
    activeGroupId: targetGroupId,
    order
  }
}

/** Puts a slide added to a hand-placed group at the end of its neighbour's row, not the board origin. */
export function placeInGroup(p: Project, added: Card, before: string[]) {
  if (!p.activeGroupId || !before.length) return
  const index = p.order.indexOf(added.id)
  const cards = new Map(p.pages.map((c) => [c.id, c]))
  const neighbour = cards.get(before[Math.max(0, index - 1)])
  if (!neighbour || !(neighbour.pinned || neighbour.locked)) return
  const row = before.map((id) => cards.get(id)!).filter((c) => c && Math.abs(c.y - neighbour.y) < 4)
  const size = artboardSize(p, added)
  const y = neighbour.y
  let x = Math.max(...row.map((c) => c.x + artboardSize(p, c).width)) + 72
  for (;;) {
    const obstacle = p.pages.find((c) => {
      if (c === added) return false
      const { width, height } = artboardSize(p, c)
      return x < c.x + width + 8 && x + size.width + 8 > c.x && y < c.y + height + 8 && y + size.height + 8 > c.y
    })
    if (!obstacle) break
    x = obstacle.x + artboardSize(p, obstacle).width + 72
  }
  if (Math.max(Math.abs(x), Math.abs(y)) <= 1e6) Object.assign(added, { x, y, pinned: true })
}

function laneExtent(project: FormatContext, vertical: boolean, card?: Card) {
  const size = artboardSize(project, card)
  return vertical ? Math.ceil(size.height) + 30 : size.width
}

function hasMovedOverlap(project: FormatContext, pages: Card[], slots: ReadonlyMap<string, Point>) {
  // A card always fits in one bucket, so only neighboring origins can intersect it.
  const limits = artboardSize()
  const buckets = new Map<string, { card: Card; width: number; height: number }[]>()
  for (const card of pages) {
    const { width, height } = artboardSize(project, card)
    const column = Math.floor(card.x / limits.width)
    const row = Math.floor(card.y / limits.height)
    for (let x = column - 1; x <= column + 1; x++)
      for (let y = row - 1; y <= row + 1; y++) {
        for (const other of buckets.get(`${x}:${y}`) ?? []) {
          if (!slots.has(card.id) && !slots.has(other.card.id)) continue
          if (
            card.x < other.card.x + other.width && card.x + width > other.card.x &&
            card.y < other.card.y + other.height && card.y + height > other.card.y
          ) return true
        }
      }
    const key = `${column}:${row}`
    const bucket = buckets.get(key) ?? []
    bucket.push({ card, width, height })
    buckets.set(key, bucket)
  }
  return false
}

type Place = (id: string, point: Point) => void
function closeGap(
  source: SlideGroup,
  next: SlideGroup,
  run: string[],
  moving: Card,
  cards: Map<string, Card>,
  put: Place
) {
  const members = new Set(run)
  const index = source.order.indexOf(moving.id)
  for (let i = index + 1; i < source.order.length && members.has(source.order[i]); i++) {
    const id = source.order[i]
    if (cards.get(id)?.locked) break
    put(id, cards.get(source.order[i - 1])!)
  }
  if (run.length === 1) next.emptySlot = { x: moving.x, y: moving.y, index }
}

// Shift a shared ending once, by the change in the longest incoming branch.
function shiftJoin(
  p: Project,
  groups: SlideGroup[],
  target: SlideGroup,
  last: Card,
  vertical: boolean,
  cards: Map<string, Card>,
  slots: Map<string, Point>,
  put: Place
) {
  const axis = vertical ? 'y' : 'x'
  const tail = target.order.slice(target.order.indexOf(last.id) + 1)
  const join = cards.get(tail[0])
  if (!join || join[axis] <= last[axis]) return
  function end(list: SlideGroup[], projected: boolean) {
    let right = -Infinity
    for (const g of list) {
      const i = g.order.indexOf(tail[0])
      if (i < 1) continue
      const id = g.order[i - 1]
      const card = cards.get(id)!
      const point = (projected && slots.get(id)) || card
      const emptyEnd = g.emptySlot ? g.emptySlot[axis] + laneExtent(p, vertical) : -Infinity
      right = Math.max(right, point[axis] + laneExtent(p, vertical, card), emptyEnd)
    }
    return right
  }
  const previousEnd = end(p.slideGroups, false)
  const delta = end(groups, true) - previousEnd
  if (!delta || join[axis] < previousEnd) return
  if (delta < 0 && tail.some((id) => cards.get(id)?.locked)) return
  for (const id of tail) {
    const c = cards.get(id)!
    put(id, { ...c, [axis]: c[axis] + delta })
  }
}

// The separate drag-out command shares the same source compaction as a transfer.
export function closeDetachedGap(p: Project, moving: Card, order: string[]) {
  const source = p.slideGroups.find((g) => g.id === p.activeGroupId)
  if (!source || moving.locked) return
  const shared = new Set(p.slideGroups.filter((g) => g !== source).flatMap((g) => g.order))
  if (shared.has(moving.id)) return
  const run = source.order.filter((id) => !shared.has(id))
  const cards = new Map(p.pages.map((c) => [c.id, c]))
  const slots = new Map<string, Point>()
  const next = { ...source, order }
  const put: Place = (id, { x, y }) => {
    slots.set(id, { x, y })
  }
  closeGap(source, next, run, moving, cards, put)
  const lane = run.map((id) => cards.get(id)!)
  shiftJoin(
    p,
    p.slideGroups.map((g) => (g === source ? next : g)),
    source,
    lane.at(-1)!,
    verticalLane(lane),
    cards,
    slots,
    put
  )
  const remaining = p.pages.filter((card) => card.id !== moving.id).map((card) => ({ ...card, ...slots.get(card.id) }))
  if (!hasMovedOverlap(p, remaining, slots))
    for (const [id, point] of slots) Object.assign(cards.get(id)!, point, { pinned: true })
  Object.assign(source, next)
}

// A drag from the outline has no board coordinates. Park that card below
// the branches and close its old slot exactly as a drag on the board would.
export function detachGroupPage(
  project: Project,
  pageId: string,
  position?: Point,
  groupId = project.activeGroupId
): Project {
  const group = project.slideGroups.find((g) => g.id === groupId)
  if (groupId && !group) throw Error(m.app_group_missing())
  const order = group?.order ?? project.order
  if (!order.includes(pageId) || order.length === 1) throw Error(m.app_group_minimum())
  const next = order.filter((id) => id !== pageId)
  const rules = group ? group.rules : project.defaultRules
  validateOrder(project, next, rules)
  enforceDependencies(project, next, rules)
  const draft = {
    ...project,
    pages: project.pages.map((c) => ({ ...c })),
    slideGroups: project.slideGroups.map((g) => ({ ...g }))
  }
  const card = draft.pages.find((c) => c.id === pageId)!
  if (position && card.locked) throw Error(m.app_locked_position())
  if (group && !card.locked && !project.slideGroups.some((g) => g !== group && g.order.includes(pageId))) {
    const destination = position ?? { x: card.x, y: Math.max(...project.pages.map((c) => c.y)) + 260 }
    if (Math.abs(destination.y) > 1e6) throw Error(m.app_outside_canvas())
    closeDetachedGap({ ...draft, activeGroupId: group.id }, card, next)
    Object.assign(card, destination, { pinned: true })
  } else if (position) Object.assign(card, position, { pinned: true })
  if (group) draft.slideGroups.find((g) => g.id === group.id)!.order = next
  if (groupId === project.activeGroupId) draft.order = next
  return draft
}
