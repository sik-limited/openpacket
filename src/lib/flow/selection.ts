import {
  clampPosition,
  getNodesInSelectionRect,
  getSelectionChanges,
  getSelectionRect,
  isInternalNode,
  nodeToRect,
  snapPosition
} from './geometry.ts'
import { getParentChain } from './internal.ts'

import type {
  CoordinateExtent,
  FlowNode,
  InternalNode,
  Rect,
  SelectionMode,
  SelectionRect,
  SnapGrid,
  XYPosition
} from './types'

export type DragItem = {
  id: string
  position: XYPosition
  distance: XYPosition
  parentId?: string
  internals: { positionAbsolute: XYPosition }
  measured: { width: number; height: number }
  dragging?: boolean
}

export type GetDragItemsOptions = {
  nodeLookup: Map<string, InternalNode>
  nodeId?: string
  selectedIds?: Set<string>
  nodesDraggable?: boolean
  onlyDragNode?: boolean
  positionMode?: 'absolute' | 'parent-relative'
  pointer: XYPosition
}

export function getDragItems({
  nodeLookup,
  nodeId,
  selectedIds = new Set(),
  nodesDraggable = true,
  onlyDragNode = false,
  positionMode = 'parent-relative',
  pointer
}: GetDragItemsOptions): Map<string, DragItem> {
  const items = new Map<string, DragItem>()

  for (const node of nodeLookup.values()) {
    const grabbed = node.id === nodeId
    const dragged = onlyDragNode ? grabbed : grabbed || !!node.selected || selectedIds.has(node.id)
    const draggable = node.draggable ?? nodesDraggable

    if (!dragged || !draggable || node.hidden) continue
    if (
      !onlyDragNode &&
      positionMode === 'parent-relative' &&
      node.parentId &&
      getParentChain(node, nodeLookup).some(
        (parent) =>
          !parent.hidden &&
          (parent.draggable ?? nodesDraggable) &&
          (parent.selected || selectedIds.has(parent.id) || parent.id === nodeId)
      )
    )
      continue

    items.set(node.id, {
      id: node.id,
      position: { ...node.position },
      parentId: node.parentId,
      distance: {
        x: pointer.x - node.internals.positionAbsolute.x,
        y: pointer.y - node.internals.positionAbsolute.y
      },
      internals: { positionAbsolute: { ...node.internals.positionAbsolute } },
      measured: {
        width: node.measured.width ?? node.width ?? 0,
        height: node.measured.height ?? node.height ?? 0
      },
      dragging: node.dragging
    })
  }

  return items
}

export type UpdateDragItemsOptions = {
  snapGrid?: SnapGrid | null
  nodeExtent?: CoordinateExtent
}

export function updateDragItems(
  items: Map<string, DragItem>,
  pointer: XYPosition,
  { snapGrid, nodeExtent }: UpdateDragItemsOptions = {}
): { id: string; position: XYPosition }[] {
  const values = [...items.values()]
  if (!values.length) return []

  const ref = values[0]
  let delta = {
    x: pointer.x - ref.distance.x - ref.internals.positionAbsolute.x,
    y: pointer.y - ref.distance.y - ref.internals.positionAbsolute.y
  }

  if (snapGrid) {
    const target = {
      x: ref.internals.positionAbsolute.x + delta.x,
      y: ref.internals.positionAbsolute.y + delta.y
    }
    const snapped = snapPosition(target, snapGrid)
    delta = { x: delta.x + snapped.x - target.x, y: delta.y + snapped.y - target.y }
  }

  // Multi-drag keeps the selection rigid: clamp one shared delta against the
  // union bounds instead of clamping every node independently.
  if (nodeExtent && values.length > 1) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const item of values) {
      minX = Math.min(minX, item.internals.positionAbsolute.x)
      minY = Math.min(minY, item.internals.positionAbsolute.y)
      maxX = Math.max(maxX, item.internals.positionAbsolute.x + item.measured.width)
      maxY = Math.max(maxY, item.internals.positionAbsolute.y + item.measured.height)
    }
    delta = {
      x: Math.min(Math.max(delta.x, nodeExtent[0][0] - minX), nodeExtent[1][0] - maxX),
      y: Math.min(Math.max(delta.y, nodeExtent[0][1] - minY), nodeExtent[1][1] - maxY)
    }
  }

  return values.map((item) => {
    let position = {
      x: item.position.x + delta.x,
      y: item.position.y + delta.y
    }

    if (values.length === 1 && nodeExtent) {
      const absolute = clampPosition(
        {
          x: item.internals.positionAbsolute.x + delta.x,
          y: item.internals.positionAbsolute.y + delta.y
        },
        nodeExtent,
        item.measured
      )
      position = {
        x: item.position.x + (absolute.x - item.internals.positionAbsolute.x),
        y: item.position.y + (absolute.y - item.internals.positionAbsolute.y)
      }
    }

    return { id: item.id, position }
  })
}

export function getSelectionBounds(nodes: InternalNode[]): Rect | null {
  if (!nodes.length) return null
  let x = Infinity
  let y = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const node of nodes) {
    const rect = nodeToRect(node)
    x = Math.min(x, rect.x)
    y = Math.min(y, rect.y)
    x2 = Math.max(x2, rect.x + rect.width)
    y2 = Math.max(y2, rect.y + rect.height)
  }
  return { x, y, width: x2 - x, height: y2 - y }
}

export function selectNodesInRect(
  nodeLookup: Map<string, InternalNode>,
  rect: Rect,
  mode: SelectionMode = 'partial'
): string[] {
  return getNodesInSelectionRect(nodeLookup, rect, mode).map((node) => node.id)
}

export function toggleSelected(selected: string[], id: string, additive = true): string[] {
  if (!additive) return [id]
  return selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]
}

export function getSelectionChangesForIds(nodeLookup: Map<string, InternalNode>, selectedIds: string[]) {
  return getSelectionChanges(nodeLookup, new Set(selectedIds))
}

export function getNodesInRectFromPointer(
  start: XYPosition,
  end: XYPosition,
  clampToContainer = false,
  container?: { width: number; height: number }
): SelectionRect {
  const rect = getSelectionRect(start, end)
  if (!clampToContainer || !container) return rect
  const x = Math.max(0, Math.min(rect.x, container.width))
  const y = Math.max(0, Math.min(rect.y, container.height))
  return {
    ...rect,
    x,
    y,
    width: Math.min(rect.width, container.width - x),
    height: Math.min(rect.height, container.height - y)
  }
}

export function normalizeNode(node: FlowNode | InternalNode): FlowNode {
  return isInternalNode(node) ? node.internals.userNode : node
}
