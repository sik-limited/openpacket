import { getBoundsOfRects, nodeToRect } from './geometry.ts'
import type { FlowNode, InternalNode, NodeOrigin, Rect, XYPosition } from './types'

export type GroupFrameOptions = {
  padding?: number
  captionHeight?: number
  minWidth?: number
  minHeight?: number
}

export type GroupFrame = Rect & {
  pageIds: string[]
}

export function getMemberBounds(rects: Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, width: 0, height: 0 }
  return rects.reduce((bounds, rect) => getBoundsOfRects(bounds, rect), {
    x: rects[0].x,
    y: rects[0].y,
    width: rects[0].width,
    height: rects[0].height
  })
}

export function getGroupFrame(
  members: (InternalNode | Rect)[],
  ids: string[],
  options: GroupFrameOptions = {}
): GroupFrame {
  const { padding = 24, captionHeight = 22, minWidth = 0, minHeight = 0 } = options
  const rects = members.map((member) => ('internals' in member ? nodeToRect(member) : member))
  const bounds = getMemberBounds(rects)
  const width = Math.max(minWidth, bounds.width + padding * 2)
  const height = Math.max(minHeight, bounds.height + padding * 2 + captionHeight)

  return {
    x: bounds.x - padding,
    y: bounds.y - padding - captionHeight,
    width,
    height,
    pageIds: ids
  }
}

export function getGroupsByParent(nodes: Map<string, InternalNode> | InternalNode[]) {
  const groups = new Map<string, InternalNode[]>()
  for (const node of Array.isArray(nodes) ? nodes : nodes.values()) {
    if (!node.parentId) continue
    const members = groups.get(node.parentId)
    if (members) members.push(node)
    else groups.set(node.parentId, [node])
  }
  return groups
}

export function getRootNodes(nodes: Map<string, InternalNode> | InternalNode[]): InternalNode[] {
  const values = Array.isArray(nodes) ? nodes : [...nodes.values()]
  return values.filter((node) => !node.parentId || !values.some((parent) => parent.id === node.parentId))
}

export function getSubtreeIds(rootId: string, nodes: Map<string, InternalNode> | InternalNode[]): string[] {
  const values = Array.isArray(nodes) ? nodes : [...nodes.values()]
  const children = new Map<string, string[]>()
  for (const node of values) {
    if (!node.parentId) continue
    const list = children.get(node.parentId)
    if (list) list.push(node.id)
    else children.set(node.parentId, [node.id])
  }

  const result: string[] = []
  const stack = [rootId]
  const visited = new Set<string>()
  while (stack.length) {
    const id = stack.pop()!
    if (visited.has(id)) continue
    visited.add(id)
    result.push(id)
    for (const child of children.get(id) ?? []) stack.push(child)
  }
  return result
}

export function getSubtreeBounds(rootId: string, nodeLookup: Map<string, InternalNode>): Rect | null {
  const ids = getSubtreeIds(rootId, nodeLookup)
  const rects = ids
    .map((id) => nodeLookup.get(id))
    .filter((node): node is InternalNode => !!node)
    .map((node) => nodeToRect(node))
  if (!rects.length) return null
  return getMemberBounds(rects)
}

export function isDescendantOf(
  nodeId: string,
  ancestorId: string,
  nodeLookup: Map<string, InternalNode>
): boolean {
  let current = nodeLookup.get(nodeId)
  const seen = new Set<string>()
  while (current?.parentId && !seen.has(current.id)) {
    seen.add(current.id)
    if (current.parentId === ancestorId) return true
    current = nodeLookup.get(current.parentId)
  }
  return false
}

export function expandParentBounds(
  parent: Rect,
  children: Rect[]
): { x: number; y: number; width: number; height: number } {
  return getMemberBounds([parent, ...children])
}

export function getGroupRect(memberIds: string[], nodeLookup: Map<string, InternalNode>): Rect | null {
  const rects = memberIds
    .map((id) => nodeLookup.get(id))
    .filter((node): node is InternalNode => !!node)
    .map((node) => nodeToRect(node))
  if (!rects.length) return null
  return getMemberBounds(rects)
}

export function getGroupRects(
  groups: { id: string; memberIds: string[]; rect?: Rect }[],
  nodeLookup: Map<string, InternalNode>
): Map<string, Rect> {
  const result = new Map<string, Rect>()
  for (const group of groups) {
    const rect = group.rect ?? getGroupRect(group.memberIds, nodeLookup)
    if (rect) result.set(group.id, rect)
  }
  return result
}

export function getDeleteCascadeIds(
  nodes: Pick<FlowNode, 'id' | 'parentId' | 'deletable'>[],
  ids: string[]
): Set<string> {
  const deletable = new Set(nodes.filter((node) => node.deletable !== false).map((node) => node.id))
  const children = new Map<string, string[]>()
  for (const node of nodes) {
    if (!node.parentId || !deletable.has(node.id)) continue
    const list = children.get(node.parentId)
    if (list) list.push(node.id)
    else children.set(node.parentId, [node.id])
  }

  const result = new Set<string>()
  const queue = ids.filter((id) => deletable.has(id))
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    if (result.has(id)) continue
    result.add(id)
    for (const child of children.get(id) ?? []) queue.push(child)
  }
  return result
}

export function getChangeParentPatch(
  node: InternalNode,
  parentId: string | null,
  nodeLookup: Map<string, InternalNode>,
  nodeOrigin: NodeOrigin = [0, 0],
  positionMode: 'absolute' | 'parent-relative' = 'parent-relative'
): { parentId: string | null; position: XYPosition } | null {
  if (
    parentId &&
    (parentId === node.id || !nodeLookup.has(parentId) || isDescendantOf(parentId, node.id, nodeLookup))
  )
    return null
  const parent = parentId && positionMode === 'parent-relative' ? nodeLookup.get(parentId) : undefined
  const origin = node.origin ?? nodeOrigin
  const width = node.measured.width ?? node.width ?? 0
  const height = node.measured.height ?? node.height ?? 0
  return {
    parentId,
    position: {
      x: node.internals.positionAbsolute.x + width * origin[0] - (parent?.internals.positionAbsolute.x ?? 0),
      y: node.internals.positionAbsolute.y + height * origin[1] - (parent?.internals.positionAbsolute.y ?? 0)
    }
  }
}

export function getGroupDepth(node: InternalNode, nodeLookup: Map<string, InternalNode>): number {
  let depth = 0
  const seen = new Set([node.id])
  let current = node
  while (current.parentId && !seen.has(current.parentId)) {
    seen.add(current.parentId)
    const parent = nodeLookup.get(current.parentId)
    if (!parent) break
    depth += 1
    current = parent
  }
  return depth
}

export function sortGroupsByDepth(nodes: Map<string, InternalNode> | InternalNode[]): InternalNode[] {
  const values = Array.isArray(nodes) ? nodes : [...nodes.values()]
  const lookup = new Map(values.map((node) => [node.id, node]))
  const depths = new Map(values.map((node) => [node.id, getGroupDepth(node, lookup)]))
  return [...values].sort((a, b) => {
    const depth = depths.get(a.id)! - depths.get(b.id)!
    return depth || a.internals.z - b.internals.z
  })
}
