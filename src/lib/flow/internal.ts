import {
  clampPosition,
  getHandlePosition,
  getNodePositionWithOrigin,
  infiniteExtent,
  isNumeric,
  nodeDimensions,
  nodeToRect
} from './geometry.ts'
import type {
  CoordinateExtent,
  Dimensions,
  FlowNode,
  HandleBounds,
  InternalNode,
  NodeHandle,
  NodeHandleBounds,
  NodeOrigin,
  Rect,
  XYPosition,
  ZIndexMode
} from './types'

export type NodeMeasurement = {
  dimensions?: Partial<Dimensions>
  handleBounds?: NodeHandleBounds
}

export const SELECTED_NODE_Z = 1000
export const ROOT_PARENT_Z_INCREMENT = 10

export type BuildOptions = {
  nodeOrigin?: NodeOrigin
  nodeExtent?: CoordinateExtent
  elevateNodesOnSelect?: boolean
  zIndexMode?: ZIndexMode
  positionMode?: 'absolute' | 'parent-relative'
  defaults?: Partial<FlowNode>
  measurements?: Map<string, NodeMeasurement>
}

export type BuildResult = {
  nodeLookup: Map<string, InternalNode>
  parentLookup: Map<string, Map<string, InternalNode>>
  nodesInitialized: boolean
  hasSelectedNodes: boolean
  removed: string[]
}

function isManualZIndexMode(mode: ZIndexMode = 'basic') {
  return mode === 'manual'
}

export function calculateZ(
  node: Pick<FlowNode, 'zIndex' | 'selected'>,
  selectedNodeZ: number,
  zIndexMode: ZIndexMode = 'basic'
) {
  const zIndex = isNumeric(node.zIndex) ? node.zIndex : 0
  if (isManualZIndexMode(zIndexMode)) return zIndex
  return zIndex + (node.selected ? selectedNodeZ : 0)
}

export function parseHandles(
  node: Pick<FlowNode, 'id' | 'handles' | 'measured'>
): NodeHandleBounds | undefined {
  if (!node.handles) return undefined

  const source: HandleBounds[] = []
  const target: HandleBounds[] = []

  for (const handle of node.handles) {
    const bounds = declaredHandle(node, handle)
    if (handle.type === 'source') source.push(bounds)
    else target.push(bounds)
  }

  return { source, target }
}

function declaredHandle(node: Pick<FlowNode, 'id' | 'measured'>, handle: NodeHandle): HandleBounds {
  const width = handle.width ?? 1
  const height = handle.height ?? 1
  return {
    id: handle.id ?? null,
    connectableEnd: handle.connectableEnd,
    nodeId: node.id,
    x: handle.x ?? 0,
    y: handle.y ?? 0,
    width,
    height,
    position: handle.position,
    type: handle.type
  }
}

function extentFor(node: FlowNode, nodeExtent: CoordinateExtent, parent?: InternalNode): CoordinateExtent {
  if (node.extent === 'parent' && parent) {
    const { width, height } = nodeDimensions(parent)
    const { x, y } = parent.internals.positionAbsolute
    return [
      [x, y],
      [x + width, y + height]
    ]
  }
  if (Array.isArray(node.extent)) return node.extent
  return nodeExtent
}

function absolutePosition(
  node: FlowNode,
  nodeOrigin: NodeOrigin,
  nodeExtent: CoordinateExtent,
  parent?: InternalNode,
  positionMode: 'absolute' | 'parent-relative' = 'parent-relative'
): XYPosition {
  const withOrigin = getNodePositionWithOrigin(node, nodeOrigin)
  const extent = extentFor(node, nodeExtent, parent)
  const absolute =
    parent && positionMode === 'parent-relative'
      ? {
          x: parent.internals.positionAbsolute.x + withOrigin.x,
          y: parent.internals.positionAbsolute.y + withOrigin.y
        }
      : withOrigin
  const clamped = clampPosition(absolute, extent, nodeDimensions(node))

  if (node.extent === 'parent' && parent) {
    const size = nodeDimensions(parent)
    const origin = parent.internals.positionAbsolute
    return clampPosition(
      clamped,
      [
        [origin.x, origin.y],
        [origin.x + size.width, origin.y + size.height]
      ],
      nodeDimensions(node)
    )
  }

  return clamped
}

export function buildInternalNodes(
  nodes: FlowNode[],
  options: BuildOptions = {},
  previous?: Map<string, InternalNode>
): BuildResult {
  const {
    nodeOrigin = [0, 0],
    nodeExtent = infiniteExtent,
    elevateNodesOnSelect = true,
    zIndexMode = 'basic',
    positionMode = 'parent-relative',
    defaults = {},
    measurements
  } = options

  const nodeLookup = new Map<string, InternalNode>()
  const parentLookup = new Map<string, Map<string, InternalNode>>()
  const selectedNodeZ = elevateNodesOnSelect && !isManualZIndexMode(zIndexMode) ? SELECTED_NODE_Z : 0
  const rootParentIndex = { i: 0 }
  const processed = new Set<string>()
  const deferred = new Map<string, InternalNode[]>()
  let nodesInitialized = nodes.length > 0
  let hasSelectedNodes = false

  const makeInternal = (userNode: FlowNode): InternalNode => {
    const previousNode = previous?.get(userNode.id)
    const unchanged = previousNode?.internals.userNode === userNode
    if (unchanged && previousNode) {
      return previousNode
    }

    const measurement = measurements?.get(userNode.id)
    const measured = {
      width: userNode.measured?.width ?? measurement?.dimensions?.width,
      height: userNode.measured?.height ?? measurement?.dimensions?.height
    }
    return {
      ...defaults,
      ...userNode,
      measured,
      internals: {
        positionAbsolute: absolutePosition(
          { ...userNode, measured },
          nodeOrigin,
          nodeExtent,
          undefined,
          positionMode
        ),
        z: calculateZ(userNode, selectedNodeZ, zIndexMode),
        userNode,
        handleBounds:
          parseHandles(userNode) ?? measurement?.handleBounds ?? previousNode?.internals.handleBounds,
        isParent: false
      }
    }
  }

  const updateNode = (node: InternalNode) => {
    const existing = nodeLookup.get(node.id)
    if (existing) Object.assign(existing, node)
    else nodeLookup.set(node.id, node)
  }

  const resolve = (node: InternalNode) => {
    if (node.parentId && !processed.has(node.parentId)) {
      const children = deferred.get(node.parentId) ?? []
      children.push(node)
      deferred.set(node.parentId, children)
      return
    }

    if (node.parentId) {
      const parent = nodeLookup.get(node.parentId)
      if (parent) {
        if (!parent.parentId && parent.internals.rootParentIndex === undefined && zIndexMode === 'auto') {
          parent.internals.rootParentIndex = ++rootParentIndex.i
          parent.internals.z += rootParentIndex.i * ROOT_PARENT_Z_INCREMENT
        } else if (parent.internals.rootParentIndex !== undefined) {
          rootParentIndex.i = parent.internals.rootParentIndex
        }

        const positionAbsolute = absolutePosition(node, nodeOrigin, nodeExtent, parent, positionMode)
        const childZ = calculateZ(node, selectedNodeZ, zIndexMode)
        const parentZ = parent.internals.z ?? 0
        const z = parentZ >= childZ ? parentZ + 1 : childZ

        node.internals.positionAbsolute = positionAbsolute
        node.internals.z = z
        updateNode(node)

        const children = parentLookup.get(parent.id)
        if (children) children.set(node.id, node)
        else parentLookup.set(parent.id, new Map([[node.id, node]]))
        if (!parent.internals.isParent) parent.internals.isParent = true
      } else if (typeof console !== 'undefined') {
        console.warn(`Parent node "${node.parentId}" is missing for child node "${node.id}"`)
      }
    }

    processed.add(node.id)

    const waiting = deferred.get(node.id)
    if (waiting) {
      deferred.delete(node.id)
      for (const child of waiting) resolve(child)
    }
  }

  for (const userNode of nodes) {
    const internal = makeInternal(userNode)
    updateNode(internal)

    if (
      (internal.measured.width === undefined || internal.measured.height === undefined) &&
      !internal.hidden
    ) {
      nodesInitialized = false
    }

    hasSelectedNodes ||= userNode.selected ?? false
  }

  for (const node of nodeLookup.values()) resolve(node)

  const removed: string[] = []
  if (previous) {
    for (const id of previous.keys()) if (!nodeLookup.has(id)) removed.push(id)
  }

  return { nodeLookup, parentLookup, nodesInitialized, hasSelectedNodes, removed }
}

export function sortNodesForRender(nodes: Map<string, InternalNode> | InternalNode[]): InternalNode[] {
  const values = Array.isArray(nodes) ? [...nodes] : [...nodes.values()]
  return values.sort((a, b) => a.internals.z - b.internals.z)
}

export function getNodeAtPoint(
  nodes: Map<string, InternalNode> | InternalNode[],
  point: XYPosition,
  filter?: (node: InternalNode) => boolean
): InternalNode | undefined {
  const values = sortNodesForRender(nodes)
  for (let i = values.length - 1; i >= 0; i--) {
    const node = values[i]
    if (node.hidden) continue
    if (filter && !filter(node)) continue
    const rect = nodeToRect(node)
    if (
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height
    ) {
      return node
    }
  }
  return undefined
}

export function getParentChain(node: InternalNode, nodeLookup: Map<string, InternalNode>): InternalNode[] {
  const chain: InternalNode[] = []
  const visited = new Set([node.id])
  let current = node
  while (current.parentId && !visited.has(current.parentId)) {
    visited.add(current.parentId)
    const parent = nodeLookup.get(current.parentId)
    if (!parent) break
    chain.push(parent)
    current = parent
  }
  return chain
}

export function isParentSelected(node: InternalNode, nodeLookup: Map<string, InternalNode>): boolean {
  return getParentChain(node, nodeLookup).some((parent) => parent.selected)
}

export function getNodeDimensionsWithFallback(node: InternalNode): Dimensions {
  return nodeDimensions(node)
}

export function getAbsoluteRect(node: InternalNode): Rect {
  return nodeToRect(node)
}

export function getHandlePoint(
  node: InternalNode,
  type: 'source' | 'target',
  handleId?: string | null
): XYPosition {
  const bounds = node.internals.handleBounds?.[type]
  const handle = handleId ? bounds?.find((item) => item.id === handleId) : bounds?.[0]
  return getHandlePosition(node, handle ?? null, type === 'source' ? 'right' : 'left')
}

export function moveNodeBy(
  node: InternalNode,
  delta: XYPosition,
  nodeExtent: CoordinateExtent = infiniteExtent
): InternalNode {
  const dimensions = nodeDimensions(node)
  const positionAbsolute = clampPosition(
    {
      x: node.internals.positionAbsolute.x + delta.x,
      y: node.internals.positionAbsolute.y + delta.y
    },
    nodeExtent,
    dimensions
  )
  return {
    ...node,
    position: {
      x: node.position.x + (positionAbsolute.x - node.internals.positionAbsolute.x),
      y: node.position.y + (positionAbsolute.y - node.internals.positionAbsolute.y)
    },
    internals: { ...node.internals, positionAbsolute }
  }
}
