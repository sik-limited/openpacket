import { m } from '#lib/paraglide/messages.js'
import { groupEdges } from './group-edges.ts'
import type { ELK, ElkNode } from 'elkjs/lib/elk-api'
import type { Card, Project } from '../../../types'
import { artboardSize } from '../../../page-format.ts'

export type FlowOptions = { mode: 'right' | 'down' | 'free'; gap: number; wrapEvery?: number }
export type Placement = { pageId: string; x: number; y: number }
export type ApplyLayout = (revision: number, positions: Placement[]) => Promise<void>
type Box = { x: number; y: number; width: number; height: number }
type Unit = Box & { id: string; members: Card[] }

// A folded stack moves as a single rigid block. A scope boundary or lock fixes the whole block.
export function layoutScope(
  project: Pick<Project, 'pages' | 'stacks' | 'order'> &
    Partial<Pick<Project, 'slideGroups' | 'activeGroupId' | 'type' | 'pageSize'>>,
  scope: Set<string>
) {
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
    const bounds = members.map((card) => {
      const { width, height } = artboardSize(project, card)
      return { x: card.x, y: card.y, width, height: Math.ceil(height) + 30 }
    })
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
  return { units, fixed, edges }
}

export async function elkLayout(
  engine: Pick<ELK, 'layout'>,
  { units, fixed, edges }: ReturnType<typeof layoutScope>,
  { mode, gap, wrapEvery = 0 }: FlowOptions
): Promise<Placement[]> {
  if (!Number.isFinite(gap) || gap < 8) throw Error(m.app_spacing_invalid())
  if (!Number.isSafeInteger(wrapEvery) || wrapEvery < 0) throw Error(m.app_wrap_invalid())
  if (!units.length) return []
  const free = mode === 'free',
    vertical = mode === 'down'
  const branched = !free && !wrapEvery && edges.some((edge) => !edge.active)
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
  const left = Math.min(...units.map((c) => c.x))
  const top = Math.min(...units.map((c) => c.y))
  const offsetX = left - Math.min(...[...nodes.values()].map((n) => n.x!))
  const offsetY = top - Math.min(...[...nodes.values()].map((n) => n.y!))
  const placed = [...fixed]
  const changes: Placement[] = []
  // Fold the single ELK chain at exact unit boundaries. A folded stack occupies one slot.
  let lineStart = 0,
    lineOffset = 0,
    lineSize = 0,
    nextSlot = 0
  for (const [index, unit] of units.entries()) {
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
    for (;;) {
      const obstacle = placed.find(
        (b) =>
          x < b.x + b.width + 8 &&
          x + unit.width + 8 > b.x &&
          y < b.y + b.height + 8 &&
          y + unit.height + 8 > b.y
      )
      if (!obstacle) break
      if (vertical) y = Math.ceil(obstacle.y + obstacle.height + gap)
      else x = Math.ceil(obstacle.x + obstacle.width + gap)
    }
    // A lock may push a card forward. Keep later cards in the same line after it.
    if (!free && !branched) nextSlot = (vertical ? y - top + unit.height : x - left + unit.width) + gap
    placed.push({ x, y, width: unit.width, height: unit.height })
    for (const c of unit.members) {
      if (unit.x === x && unit.y === y) continue
      const next = { pageId: c.id, x: c.x + (x - unit.x), y: c.y + (y - unit.y) }
      if (Math.max(Math.abs(next.x), Math.abs(next.y)) > 1e6) throw Error(m.app_layout_overflow())
      changes.push(next)
    }
  }
  return changes
}
