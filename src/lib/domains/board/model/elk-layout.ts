import { m } from '#lib/paraglide/messages.js'
import { sameGroupMembership } from './selection-layout.ts'
import { groupEdges } from './group-edges.ts'
import type { ELK, ElkNode } from 'elkjs/lib/elk-api'
import type { Card, Project } from '../../../types'
import { artboardSize } from '../../../page-format.ts'
import { projectRegions, railSections } from '../../sequences/group-regions.ts'

export type FlowOptions = { mode: 'right' | 'down' | 'free'; gap: number; wrapEvery?: number }
export type Placement = { pageId: string; x: number; y: number }
export type ApplyLayout = (revision: number, positions: Placement[]) => Promise<void>
type Box = { x: number; y: number; width: number; height: number }
type Unit = Box & { id: string; members: Card[] }
type LayoutProject = Pick<Project, 'pages' | 'stacks' | 'order'> &
  Partial<Pick<Project, 'slideGroups' | 'activeGroupId' | 'type' | 'pageSize'>>

function peerGroups(project: LayoutProject, units: Unit[]) {
  if ((project.slideGroups?.length ?? 0) < 2) return []
  const regions = projectRegions({ ...project, slideGroups: project.slideGroups ?? [] })
  const regionByGroup = new Map(
    regions.regions.flatMap((region) => region.groups.map((group) => [group.id, region]))
  )
  const unitIndex = new Map(units.flatMap((unit, index) => unit.members.map((card) => [card.id, index])))
  const runs: Unit[][][] = []
  let run: Unit[][] | undefined
  let end = 0
  for (const { group, ids } of railSections(project, regions)) {
    const region = group && regionByGroup.get(group.id)
    const members = new Set(ids.map((id) => regions.representatives.get(id) ?? id))
    const indexes = [...new Set(ids.map((id) => unitIndex.get(id) ?? -1))]
    const start = indexes[0]
    // A partial group or a shared slide between groups breaks the run.
    if (
      !region ||
      members.size !== region.members.length ||
      region.members.some((id) => !members.has(id)) ||
      start < 0 ||
      indexes.some((index, i) => index !== start + i)
    ) {
      run = undefined
      continue
    }
    if (!run || start !== end) {
      run = []
      runs.push(run)
    }
    end = start + indexes.length
    run.push(units.slice(start, end))
  }
  return runs.filter((rows) => rows.length > 1)
}

// Independent linked groups form two banks. Keep shared pages, partial selections
// and multi-level graphs on the regular graph layout.
function linkedRows(project: LayoutProject, units: Unit[]) {
  const groups = project.slideGroups ?? []
  const sources = groups.filter((g) => g.nextGroupIds?.length)
  if (!sources.length) return
  const targets = new Set(sources.flatMap((g) => g.nextGroupIds ?? []))
  if (sources.some((g) => targets.has(g.id))) return
  const remaining = new Map(units.map((u) => [u.id, u]))
  const columns: Unit[][][] = []
  for (const bank of [sources, groups.filter((g) => targets.has(g.id))]) {
    const rows: Unit[][] = []
    for (const group of bank) {
      const row: Unit[] = []
      for (const id of group.order) {
        const unit = remaining.get(id)
        if (!unit || unit.members.length !== 1) return
        remaining.delete(id)
        row.push(unit)
      }
      if (!row.length) return
      rows.push(row)
    }
    if (!rows.length) return
    // Preserve the top-to-bottom arrangement, independent of creation order.
    rows.sort((a, b) => a[0].y - b[0].y)
    columns.push(rows)
  }
  // Leave unrelated groups on the normal layout rather than splitting them into cards.
  if (
    groups.some((g) => !sources.includes(g) && !targets.has(g.id) && g.order.some((id) => remaining.has(id)))
  )
    return
  if (remaining.size) columns[1].push([...remaining.values()].sort((a, b) => a.y - b.y || a.x - b.x))
  return columns
}

function cardBox(project: LayoutProject, card: Card): Box {
  const { width, height } = artboardSize(project, card)
  return { x: card.x, y: card.y, width, height: Math.ceil(height) + 30 }
}

// A folded stack moves as a single rigid block. A scope boundary or lock fixes the whole block.
export function layoutScope(project: LayoutProject, scope: Set<string>) {
  const byId = new Map(project.pages.map((card) => [card.id, card]))
  const stacks = new Map<string, string[]>()
  for (const stack of project.stacks ?? [])
    if (stack.collapsed) for (const id of stack.pageIds) stacks.set(id, stack.pageIds)
  const units: Unit[] = [],
    fixed: Box[] = []
  const visited = new Set<string>()
  for (const id of [...project.order, ...byId.keys()]) {
    if (visited.has(id) || !byId.has(id)) continue
    const members = (stacks.get(id) ?? [id]).map((key) => byId.get(key)!).filter(Boolean)
    for (const card of members) visited.add(card.id)
    const bounds = members.map((card) => cardBox(project, card))
    if (members.some((card) => card.locked || !scope.has(card.id))) {
      fixed.push(...bounds)
      continue
    }
    const xs = members.map((c) => c.x),
      ys = members.map((c) => c.y)
    const x = Math.min(...xs),
      y = Math.min(...ys)
    units.push({
      id,
      members,
      x,
      y,
      width: Math.max(...bounds.map((box) => box.x + box.width)) - x,
      height: Math.max(...bounds.map((box) => box.y + box.height)) - y
    })
  }
  const representatives = new Map(units.flatMap((unit) => unit.members.map((c) => [c.id, unit.id] as const)))
  const edges = groupEdges(project, representatives).filter(
    ({ from, to }) => representatives.has(from) && representatives.has(to)
  )
  return { units, fixed, edges, peerGroups: peerGroups(project, units), linked: linkedRows(project, units) }
}

// Use the local reading order without pulling other branches into the graph.
// All other pages still reserve their space as fixed obstacles.
export function selectionLayoutScope(project: Project, ids: Set<string>, groupId?: string) {
  if (!sameGroupMembership(project.slideGroups, ids)) return
  const groups = project.slideGroups.filter((group) => group.order.some((id) => ids.has(id)))
  const group = groups.find((group) => group.id === (groupId ?? project.activeGroupId)) ?? groups[0]
  const order = group?.order ?? project.baseOrder ?? project.order
  const scope = layoutScope({ ...project, order, slideGroups: [] }, ids)
  // Slides locked inside the selection stay put, so the others must flow around them one by one.
  if (project.pages.some((card) => card.locked && ids.has(card.id))) return scope
  const grouped = new Set(project.slideGroups.flatMap((group) => group.order))
  const loose = project.pages
    .filter((card) => !ids.has(card.id) && !grouped.has(card.id))
    .map((card) => cardBox(project, card))
  return { ...scope, loose }
}

export function groupLayoutScope(project: Project, groupId: string) {
  const { regions, collapsedStacks } = projectRegions(project)
  const region = regions.find((r) => r.groups.some((g) => g.id === groupId))
  if (!region?.members.length) return
  const ids = new Set(region.members)
  for (const stack of collapsedStacks)
    if (ids.has(stack.pageIds[0])) for (const id of stack.pageIds) ids.add(id)
  return selectionLayoutScope(project, ids, groupId)
}

/** Top-left corner of the group, ignoring slides stranded away from the majority. */
function groupOrigin(units: Unit[]) {
  const near = (a: Unit, b: Unit) => {
    const reach = 2 * Math.max(a.width, b.width)
    return (
      a.x - b.x - b.width <= reach &&
      b.x - a.x - a.width <= reach &&
      a.y - b.y - b.height <= reach &&
      b.y - a.y - a.height <= reach
    )
  }
  const remaining = new Set(units)
  let main = units
  for (const seed of units) {
    if (!remaining.delete(seed)) continue
    const cluster = [seed]
    for (const unit of cluster)
      for (const other of remaining)
        if (near(unit, other)) {
          remaining.delete(other)
          cluster.push(other)
        }
    if (cluster.length * 2 > units.length) {
      main = cluster
      break
    }
  }
  return { left: Math.min(...main.map((c) => c.x)), top: Math.min(...main.map((c) => c.y)) }
}

/** Moves a finished group as one block to the nearest free space below or to the right. */
function clearGroup(boxes: Box[], fixed: Box[], gap: number) {
  const x = Math.min(...boxes.map((b) => b.x)),
    y = Math.min(...boxes.map((b) => b.y))
  const block = {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y
  }
  const right = { ...block },
    down = { ...block }
  // Leave room for the frame and header of the neighbouring group.
  const margin = Math.max(192, gap * 3)
  clearObstacles(right, fixed, margin, false)
  clearObstacles(down, fixed, margin, true)
  return down.y - y <= right.x - x ? { dx: 0, dy: down.y - y } : { dx: right.x - x, dy: 0 }
}

const collides = (a: Box, b: Box) =>
  a.x < b.x + b.width + 8 && a.x + a.width + 8 > b.x && a.y < b.y + b.height + 8 && a.y + a.height + 8 > b.y

function clearObstacles(box: Box, placed: Box[], gap: number, vertical: boolean) {
  for (;;) {
    const obstacle = placed.find((b) => collides(box, b))
    if (!obstacle) return
    if (vertical) box.y = Math.ceil(obstacle.y + obstacle.height + gap)
    else box.x = Math.ceil(obstacle.x + obstacle.width + gap)
  }
}

function addMoves(changes: Placement[], unit: Unit, x: number, y: number) {
  if (unit.x === x && unit.y === y) return
  for (const c of unit.members) {
    const next = { pageId: c.id, x: c.x + (x - unit.x), y: c.y + (y - unit.y) }
    if (Math.max(Math.abs(next.x), Math.abs(next.y)) > 1e6) throw Error(m.app_layout_overflow())
    changes.push(next)
  }
}

function layoutGroupRows({ units, fixed, peerGroups, linked }: ReturnType<typeof layoutScope>, gap: number) {
  const byFirst = new Map(peerGroups.map((rows) => [rows[0][0].id, rows]))
  // Leave room between group frames for their headers and the returning presentation edge.
  const rowGap = Math.max(192, gap * 3)
  const blocks: {
    width: number
    top: number
    bottom: number
    offsets: { unit: Unit; x: number; y: number }[]
  }[] = []
  let centerY = units[0].height / 2
  for (let i = 0; i < units.length;) {
    const rows = byFirst.get(units[i].id) ?? [[units[i]]]
    const heights = rows.map((row) => Math.max(...row.map((unit) => unit.height)))
    const top = Math.round(centerY - heights[0] / 2)
    const offsets = []
    let y = top
    let width = 0
    for (const [rowIndex, row] of rows.entries()) {
      const height = heights[rowIndex]
      let x = 0
      for (const unit of row) {
        offsets.push({ unit, x, y: Math.round(y + (height - unit.height) / 2) })
        width = Math.max(width, x + unit.width)
        x = Math.ceil(x + unit.width + gap)
      }
      y += height
      if (rowIndex < rows.length - 1) y += rowGap
    }
    blocks.push({ width, top, bottom: y, offsets })
    // The next block enters via the last gutter, where the edge clears the earlier rows.
    if (!linked && rows.length > 1) centerY = y - heights.at(-1)! - rowGap / 2
    i += offsets.length
  }

  let x = Math.round(Math.min(...units.map((unit) => unit.x)))
  const shiftY =
    Math.round(Math.min(...units.map((unit) => unit.y))) - Math.min(...blocks.map((block) => block.top))
  const placed = [...fixed]
  const changes: Placement[] = []
  for (const { width, top, bottom, offsets } of blocks) {
    const box = { x, y: top + shiftY, width, height: bottom - top }
    clearObstacles(box, placed, gap, false)
    placed.push(box)
    for (const offset of offsets) addMoves(changes, offset.unit, box.x + offset.x, offset.y + shiftY)
    x = Math.ceil(box.x + width + (linked ? Math.max(500, gap * 5) : gap))
  }
  return changes
}

export async function elkLayout(
  engine: Pick<ELK, 'layout'>,
  scope: ReturnType<typeof layoutScope> & { loose?: Box[] },
  { mode, gap, wrapEvery = 0 }: FlowOptions
): Promise<Placement[]> {
  if (!Number.isFinite(gap) || gap < 8) throw Error(m.app_spacing_invalid())
  if (!Number.isSafeInteger(wrapEvery) || wrapEvery < 0) throw Error(m.app_wrap_invalid())
  const { units, fixed, edges, peerGroups } = scope
  if (!units.length) return []
  const free = mode === 'free',
    vertical = mode === 'down'
  if (mode === 'right' && !wrapEvery && scope.linked) {
    return layoutGroupRows({ ...scope, units: scope.linked.flat(2), peerGroups: scope.linked }, gap)
  }
  const branched = !free && !wrapEvery && edges.some((edge) => !edge.active)
  if (mode === 'right' && !wrapEvery && !branched && peerGroups.length) return layoutGroupRows(scope, gap)
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': free ? 'sporeOverlap' : 'layered',
      'elk.direction': vertical ? 'DOWN' : 'RIGHT',
      'elk.separateConnectedComponents': 'false',
      'elk.layered.wrapping.strategy': 'OFF',
      ...(branched
        ? { 'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX', 'elk.edgeRouting': 'POLYLINE' }
        : {}),
      'elk.spacing.nodeNode': String(gap),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(gap),
      'elk.padding': '[top=0,left=0,bottom=0,right=0]'
    },
    children: units.map(({ id, x, y, width, height }) => ({ id, x, y, width, height })),
    edges: free
      ? []
      : branched
        ? edges.map(({ from, to }, i) => ({ id: 'edge-' + i, sources: [from], targets: [to] }))
        : units.slice(1).map(({ id }, i) => ({ id: 'edge-' + i, sources: [units[i].id], targets: [id] }))
  }
  const result = await engine.layout(graph)
  const nodes = new Map(result.children?.map((node) => [node.id, node]))
  if (
    nodes.size !== units.length ||
    [...nodes.values()].some((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y))
  )
    throw Error(m.app_layout_coordinates())
  // Normalise the ELK origin to the affected area, including negative board coordinates.
  const loose = free ? undefined : scope.loose
  const { left, top } = loose
    ? groupOrigin(units)
    : { left: Math.min(...units.map((c) => c.x)), top: Math.min(...units.map((c) => c.y)) }
  const offsetX = left - Math.min(...[...nodes.values()].map((n) => n.x!))
  const offsetY = top - Math.min(...[...nodes.values()].map((n) => n.y!))
  function place(obstacles: Box[]) {
    const placed = [...obstacles]
    // Fold the single ELK chain at exact unit boundaries. A folded stack occupies one slot.
    let lineStart = 0,
      lineOffset = 0,
      lineSize = 0,
      nextSlot = 0
    return units.map((unit, index) => {
      const node = nodes.get(unit.id)!
      let x = Math.round(node.x! + offsetX),
        y = Math.round(node.y! + offsetY)
      if (!free && !branched) {
        const along = vertical ? node.y! : node.x!
        if (index === 0 || (wrapEvery > 0 && index % wrapEvery === 0)) {
          if (index > 0) lineOffset += lineSize + gap
          lineStart = along
          lineSize = 0
          nextSlot = 0
        }
        const slot = Math.max(nextSlot, Math.round(along - lineStart))
        x = left + (vertical ? lineOffset : slot)
        y = top + (vertical ? slot : lineOffset)
        lineSize = Math.max(lineSize, vertical ? unit.width : unit.height)
      }
      // Fixed and out-of-scope cards stay exactly where they are. Reserve their space even if filtered out.
      const box = { x, y, width: unit.width, height: unit.height }
      clearObstacles(box, placed, gap, vertical)
      placed.push(box)
      // A lock may push a card forward. Keep later cards in the same line after it.
      if (!free && !branched)
        nextSlot = (vertical ? box.y - top + unit.height : box.x - left + unit.width) + gap
      return box
    })
  }
  // A group steps over loose slides where it stands. If it would run into another group,
  // it keeps its shape and moves as a whole instead of scattering card by card.
  let boxes = place(loose ?? fixed)
  let shift = { dx: 0, dy: 0 }
  if (loose && boxes.some((box) => fixed.some((other) => collides(box, other)))) {
    boxes = place([])
    shift = clearGroup(boxes, fixed, gap)
  }
  const changes: Placement[] = []
  for (const [i, unit] of units.entries())
    addMoves(changes, unit, boxes[i].x + shift.dx, boxes[i].y + shift.dy)
  return changes
}
