import { getEdgePosition, isEdgeVisible } from './geometry.ts'
import { getEdgePath } from './paths.ts'
import type { Connection, EdgeLayouted, FlowEdge, InternalNode, Transform, ZIndexMode } from './types'

export type LayoutEdgesOptions<EdgeType extends FlowEdge = FlowEdge> = {
  edges: EdgeType[]
  nodeLookup: Map<string, InternalNode>
  defaultEdgeOptions?: Partial<EdgeType>
  elevateEdgesOnSelect?: boolean
  zIndexMode?: ZIndexMode
  connectionMode?: 'strict' | 'loose'
  onlyRenderVisible?: boolean
  transform?: Transform
  width?: number
  height?: number
}

export function getElevatedEdgeZIndex({
  sourceNode,
  targetNode,
  selected = false,
  zIndex = 0,
  elevateOnSelect = false,
  zIndexMode = 'basic'
}: {
  sourceNode: InternalNode
  targetNode: InternalNode
  selected?: boolean
  zIndex?: number
  elevateOnSelect?: boolean
  zIndexMode?: ZIndexMode
}) {
  if (zIndexMode === 'manual') return zIndex

  const edgeZ = elevateOnSelect && selected ? zIndex + 1000 : zIndex
  const nodeZ = Math.max(
    sourceNode.parentId || (elevateOnSelect && sourceNode.selected) ? sourceNode.internals.z : 0,
    targetNode.parentId || (elevateOnSelect && targetNode.selected) ? targetNode.internals.z : 0
  )
  return edgeZ + nodeZ
}

export function layoutEdges<EdgeType extends FlowEdge = FlowEdge>({
  edges,
  nodeLookup,
  defaultEdgeOptions = {},
  elevateEdgesOnSelect = true,
  zIndexMode = 'basic',
  connectionMode = 'strict',
  onlyRenderVisible = false,
  transform = [0, 0, 1],
  width = 0,
  height = 0
}: LayoutEdgesOptions<EdgeType>): Map<string, EdgeLayouted<EdgeType>> {
  const result = new Map<string, EdgeLayouted<EdgeType>>()

  for (const edge of edges) {
    const sourceNode = nodeLookup.get(edge.source)
    const targetNode = nodeLookup.get(edge.target)
    if (edge.hidden || !sourceNode || !targetNode || sourceNode.hidden || targetNode.hidden) continue

    if (onlyRenderVisible && !isEdgeVisible({ sourceNode, targetNode, width, height, transform })) {
      continue
    }

    const position = getEdgePosition({
      sourceNode,
      targetNode,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      connectionMode
    })
    if (!position) continue

    const layouted = {
      ...defaultEdgeOptions,
      ...edge,
      ...position,
      zIndex: getElevatedEdgeZIndex({
        selected: edge.selected,
        zIndex: edge.zIndex ?? defaultEdgeOptions.zIndex ?? 0,
        sourceNode,
        targetNode,
        elevateOnSelect: elevateEdgesOnSelect,
        zIndexMode
      }),
      sourceNode,
      targetNode,
      edge
    } as EdgeLayouted<EdgeType>

    result.set(edge.id, layouted)
  }

  return result
}

export function getEdgeId({
  source,
  sourceHandle,
  target,
  targetHandle
}: Pick<Connection, 'source' | 'sourceHandle' | 'target' | 'targetHandle'>) {
  return `xy-edge__${source}${sourceHandle ?? ''}-${target}${targetHandle ?? ''}`
}

export function connectionExists(edge: Connection, edges: FlowEdge[]) {
  return edges.some(
    (item) =>
      item.source === edge.source &&
      item.target === edge.target &&
      (item.sourceHandle === edge.sourceHandle || (!item.sourceHandle && !edge.sourceHandle)) &&
      (item.targetHandle === edge.targetHandle || (!item.targetHandle && !edge.targetHandle))
  )
}

export function addEdge<EdgeType extends FlowEdge = FlowEdge>(
  connection: Connection | EdgeType,
  edges: EdgeType[],
  options: { id?: string; type?: string; data?: EdgeType['data'] } = {}
): EdgeType[] {
  const candidate = connection as EdgeType
  const normalized: Connection = {
    source: candidate.source,
    target: candidate.target,
    sourceHandle: candidate.sourceHandle ?? null,
    targetHandle: candidate.targetHandle ?? null
  }

  if (connectionExists(normalized, edges)) return edges

  const type = candidate.type ?? options.type
  const data = candidate.data ?? options.data

  return [
    ...edges,
    {
      ...candidate,
      id: options.id ?? candidate.id ?? getEdgeId(normalized),
      source: normalized.source,
      target: normalized.target,
      sourceHandle: normalized.sourceHandle,
      targetHandle: normalized.targetHandle,
      ...(type ? { type } : {}),
      ...(data ? { data } : {})
    } as EdgeType
  ]
}

export function getEdgeMarkerUrl(marker: unknown, flowId?: string | null) {
  if (!marker) return undefined
  const id = typeof marker === 'string' ? marker : getMarkerIdSafe(marker, flowId)
  return `url('#${id}')`
}

function getMarkerIdSafe(marker: object, flowId?: string | null) {
  const prefix = flowId ? `${flowId}__` : ''
  return (
    prefix +
    Object.keys(marker)
      .sort()
      .map((key) => `${key}=${(marker as Record<string, unknown>)[key]}`)
      .join('&')
  )
}

export function getEdgeLabelPosition(edge: EdgeLayouted) {
  const [, labelX, labelY] = getEdgePath(edge.type, {
    sourceX: edge.sourceX,
    sourceY: edge.sourceY,
    sourcePosition: edge.sourcePosition,
    targetX: edge.targetX,
    targetY: edge.targetY,
    targetPosition: edge.targetPosition,
    ...(edge.pathOptions ?? {})
  })
  return { x: labelX, y: labelY }
}
