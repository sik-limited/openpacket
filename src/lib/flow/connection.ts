import { getHandlePosition } from './geometry.ts'
import type {
  Connection,
  ConnectionState,
  HandleBounds,
  HandleType,
  InternalNode,
  Position,
  XYPosition
} from './types'

export type HandleRef = {
  nodeId: string
  handleId?: string | null
  type: HandleType
}

export type HandleHit = {
  handle: HandleBounds
  node: InternalNode
  distance: number
}

export function getNodeHandles(node: InternalNode): HandleBounds[] {
  return [...(node.internals.handleBounds?.source ?? []), ...(node.internals.handleBounds?.target ?? [])]
}

export function findClosestHandle(
  pointer: XYPosition,
  radius: number,
  nodeLookup: Map<string, InternalNode>,
  from: HandleRef
): HandleHit | null {
  const candidates: HandleHit[] = []

  for (const node of nodeLookup.values()) {
    if (node.hidden) continue
    for (const handle of getNodeHandles(node)) {
      if (
        handle.nodeId === from.nodeId &&
        handle.type === from.type &&
        (handle.id ?? null) === (from.handleId ?? null)
      ) {
        continue
      }
      const point = getHandlePosition(node, handle, handle.position, true)
      const distance = Math.hypot(point.x - pointer.x, point.y - pointer.y)
      if (distance <= radius) candidates.push({ handle, node, distance })
    }
  }

  if (!candidates.length) return null
  candidates.sort((a, b) => a.distance - b.distance)
  const nearest = candidates[0].distance
  const tied = candidates.filter((candidate) => candidate.distance === nearest)
  const opposite = from.type === 'source' ? 'target' : 'source'
  return tied.find((candidate) => candidate.handle.type === opposite) ?? tied[0]
}

export function canConnect(from: HandleRef, to: HandleRef, mode: 'strict' | 'loose' = 'strict') {
  if (
    from.nodeId === to.nodeId &&
    (from.handleId ?? null) === (to.handleId ?? null) &&
    from.type === to.type
  ) {
    return false
  }
  if (mode === 'strict') return from.type !== to.type
  return true
}

export function toConnection(from: HandleRef, to: HandleRef): Connection {
  return {
    source: from.type === 'source' ? from.nodeId : to.nodeId,
    target: from.type === 'target' ? from.nodeId : to.nodeId,
    sourceHandle: from.type === 'source' ? (from.handleId ?? null) : (to.handleId ?? null),
    targetHandle: from.type === 'target' ? (from.handleId ?? null) : (to.handleId ?? null)
  }
}

export function getConnectionStatus(connection: ConnectionState): 'valid' | 'invalid' | null {
  if (!connection.inProgress || connection.isValid === null) return null
  return connection.isValid ? 'valid' : 'invalid'
}

export function getOppositePosition(position: Position): Position {
  switch (position) {
    case 'top':
      return 'bottom'
    case 'right':
      return 'left'
    case 'bottom':
      return 'top'
    case 'left':
      return 'right'
  }
}

export function getOppositeType(type: HandleType): HandleType {
  return type === 'source' ? 'target' : 'source'
}
