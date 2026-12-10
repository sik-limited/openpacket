import type {
  Box,
  Connection,
  CoordinateExtent,
  Dimensions,
  FitViewOptions,
  FlowNode,
  HandleBounds,
  HandleType,
  InternalNode,
  NodeHandle,
  NodeOrigin,
  Padding,
  Position,
  Rect,
  SelectionMode,
  SelectionRect,
  Transform,
  Viewport,
  XYPosition
} from './types'

export const infiniteExtent: CoordinateExtent = [
  [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
  [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
]

export const defaultFitViewPadding = 0.05

export const clamp = (value: number, min = 0, max = 1) => Math.min(Math.max(value, min), max)

export const isNumeric = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export function rectToBox({ x, y, width, height }: Rect): Box {
  return { x, y, x2: x + width, y2: y + height }
}

export function boxToRect({ x, y, x2, y2 }: Box): Rect {
  return { x, y, width: x2 - x, height: y2 - y }
}

export function getBoundsOfBoxes(a: Box, b: Box): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    x2: Math.max(a.x2, b.x2),
    y2: Math.max(a.y2, b.y2)
  }
}

export function getBoundsOfRects(a: Rect, b: Rect): Rect {
  return boxToRect(getBoundsOfBoxes(rectToBox(a), rectToBox(b)))
}

export function getRectsOverlappingArea(a: Rect, b: Rect): number {
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return Math.ceil(x * y)
}

export function nodeDimensions(node: {
  measured?: Partial<Dimensions>
  width?: number
  height?: number
  initialWidth?: number
  initialHeight?: number
}): Dimensions {
  return {
    width: node.measured?.width ?? node.width ?? node.initialWidth ?? 0,
    height: node.measured?.height ?? node.height ?? node.initialHeight ?? 0
  }
}

export function nodeHasDimensions(node: {
  measured?: Partial<Dimensions>
  width?: number
  height?: number
  initialWidth?: number
  initialHeight?: number
}): boolean {
  return (
    (node.measured?.width ?? node.width ?? node.initialWidth) !== undefined &&
    (node.measured?.height ?? node.height ?? node.initialHeight) !== undefined
  )
}

export function isInternalNode(node: FlowNode | InternalNode): node is InternalNode {
  return 'internals' in node
}

export function getNodePositionWithOrigin(
  node: Pick<FlowNode, 'position' | 'width' | 'height' | 'initialWidth' | 'initialHeight' | 'origin'>,
  nodeOrigin: NodeOrigin = [0, 0]
): XYPosition {
  const { width, height } = nodeDimensions(node)
  const origin = node.origin ?? nodeOrigin
  return {
    x: node.position.x - width * origin[0],
    y: node.position.y - height * origin[1]
  }
}

export function nodeToRect(node: FlowNode | InternalNode, nodeOrigin: NodeOrigin = [0, 0]): Rect {
  const { width, height } = nodeDimensions(node)
  const position = isInternalNode(node)
    ? node.internals.positionAbsolute
    : getNodePositionWithOrigin(node, nodeOrigin)
  return { ...position, width, height }
}

export function nodeToBox(node: FlowNode | InternalNode, nodeOrigin: NodeOrigin = [0, 0]): Box {
  return rectToBox(nodeToRect(node, nodeOrigin))
}

export function getNodesBounds(nodes: (FlowNode | InternalNode)[], nodeOrigin: NodeOrigin = [0, 0]): Rect {
  if (!nodes.length) return { x: 0, y: 0, width: 0, height: 0 }
  let box: Box = { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity }
  for (const node of nodes) box = getBoundsOfBoxes(box, nodeToBox(node, nodeOrigin))
  return boxToRect(box)
}

export function getInternalNodesBounds(
  nodes: Map<string, InternalNode> | InternalNode[],
  filter?: (node: InternalNode) => boolean
): Rect {
  let box: Box = { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity }
  let found = false
  const values = Array.isArray(nodes) ? nodes : [...nodes.values()]
  for (const node of values) {
    if (filter && !filter(node)) continue
    box = getBoundsOfBoxes(box, nodeToBox(node))
    found = true
  }
  return found ? boxToRect(box) : { x: 0, y: 0, width: 0, height: 0 }
}

export function pointToRendererPoint(
  { x, y }: XYPosition,
  [tx, ty, scale]: Transform,
  snapToGrid = false,
  snapGrid: [number, number] = [1, 1]
): XYPosition {
  const position = { x: (x - tx) / scale, y: (y - ty) / scale }
  return snapToGrid ? snapPosition(position, snapGrid) : position
}

export function rendererPointToPoint({ x, y }: XYPosition, [tx, ty, scale]: Transform): XYPosition {
  return { x: x * scale + tx, y: y * scale + ty }
}

export function snapPosition(position: XYPosition, grid: [number, number] = [1, 1]): XYPosition {
  return {
    x: grid[0] * Math.round(position.x / grid[0]),
    y: grid[1] * Math.round(position.y / grid[1])
  }
}

export function clampPosition(
  position: XYPosition,
  extent: CoordinateExtent,
  dimensions: Partial<Dimensions> = {}
): XYPosition {
  return {
    x: clamp(position.x, extent[0][0], extent[1][0] - (dimensions.width ?? 0)),
    y: clamp(position.y, extent[0][1], extent[1][1] - (dimensions.height ?? 0))
  }
}

function parsePaddingValue(value: number | `${number}px` | `${number}%`, viewport: number) {
  if (typeof value === 'number') return Math.floor(value)
  if (value.endsWith('px')) return Math.floor(Number.parseFloat(value))
  if (value.endsWith('%')) return Math.floor((Number.parseFloat(value) / 100) * viewport)
  return 0
}

export function resolvePadding(
  padding: Padding = defaultFitViewPadding,
  width: number,
  height: number
): { top: number; right: number; bottom: number; left: number } {
  if (typeof padding !== 'object') {
    const x = parsePaddingValue(padding, width)
    const y = parsePaddingValue(padding, height)
    return { top: y, right: x, bottom: y, left: x }
  }

  const horizontal = padding.x !== undefined ? parsePaddingValue(padding.x, width) : undefined
  const vertical = padding.y !== undefined ? parsePaddingValue(padding.y, height) : undefined

  return {
    top: padding.top !== undefined ? parsePaddingValue(padding.top, height) : (vertical ?? 0),
    right: padding.right !== undefined ? parsePaddingValue(padding.right, width) : (horizontal ?? 0),
    bottom: padding.bottom !== undefined ? parsePaddingValue(padding.bottom, height) : (vertical ?? 0),
    left: padding.left !== undefined ? parsePaddingValue(padding.left, width) : (horizontal ?? 0)
  }
}

export function getViewportForBounds(
  bounds: Rect,
  width: number,
  height: number,
  minZoom = 0,
  maxZoom = Number.POSITIVE_INFINITY,
  padding: Padding = defaultFitViewPadding
): Viewport {
  if (bounds.width <= 0 || bounds.height <= 0 || width <= 0 || height <= 0) {
    return { x: 0, y: 0, zoom: 1 }
  }

  const p = resolvePadding(padding, width, height)
  const availableWidth = Math.max(1, width - p.left - p.right)
  const availableHeight = Math.max(1, height - p.top - p.bottom)
  const zoom = clamp(
    Math.min(availableWidth / bounds.width, availableHeight / bounds.height),
    minZoom,
    maxZoom
  )

  return {
    x: p.left + (availableWidth - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: p.top + (availableHeight - bounds.height * zoom) / 2 - bounds.y * zoom,
    zoom
  }
}

export function fitViewport(
  bounds: Rect,
  width: number,
  height: number,
  options: FitViewOptions & { minZoom?: number; maxZoom?: number } = {}
): Viewport {
  return getViewportForBounds(
    bounds,
    width,
    height,
    options.minZoom ?? 0,
    options.maxZoom ?? Number.POSITIVE_INFINITY,
    options.padding ?? defaultFitViewPadding
  )
}

export function getNodesInside(
  nodes: Map<string, InternalNode> | InternalNode[],
  rect: Rect,
  transform: Transform = [0, 0, 1],
  partially = false,
  excludeNonSelectableNodes = false
): InternalNode[] {
  const [tx, ty, scale] = transform
  const pane = {
    x: (rect.x - tx) / scale,
    y: (rect.y - ty) / scale,
    width: rect.width / scale,
    height: rect.height / scale
  }

  const result: InternalNode[] = []
  const values = Array.isArray(nodes) ? nodes : [...nodes.values()]
  for (const node of values) {
    if (excludeNonSelectableNodes && node.selectable === false) continue
    if (node.hidden) continue

    const { width, height } = nodeDimensions(node)
    const { x, y } = node.internals.positionAbsolute
    const nodeRect = { x, y, width, height }
    const area = width * height
    const overlappingArea = getRectsOverlappingArea(pane, nodeRect)
    const isVisible =
      !node.internals.handleBounds || (partially ? overlappingArea > 0 : overlappingArea >= area)

    if (isVisible || node.dragging) result.push(node)
  }
  return result
}

export function isEdgeVisible({
  sourceNode,
  targetNode,
  width,
  height,
  transform
}: {
  sourceNode: InternalNode
  targetNode: InternalNode
  width: number
  height: number
  transform: Transform
}): boolean {
  const edgeBox = getBoundsOfBoxes(nodeToBox(sourceNode), nodeToBox(targetNode))
  if (edgeBox.x === edgeBox.x2) edgeBox.x2 += 1
  if (edgeBox.y === edgeBox.y2) edgeBox.y2 += 1

  const [tx, ty, scale] = transform
  const view: Rect = {
    x: -tx / scale,
    y: -ty / scale,
    width: width / scale,
    height: height / scale
  }
  return getRectsOverlappingArea(view, boxToRect(edgeBox)) > 0
}

export function calcAutoPan(
  position: XYPosition,
  bounds: Dimensions,
  speed = 15,
  distance = 40
): [number, number] {
  const velocity = (value: number, min: number, max: number) => {
    if (value < min) return clamp(Math.abs(value - min), 1, min) / min
    if (value > max) return (-1 * clamp(Math.abs(value - max), 1, min)) / min
    return 0
  }
  return [
    velocity(position.x, distance, bounds.width - distance) * speed,
    velocity(position.y, distance, bounds.height - distance) * speed
  ]
}

export function getSelectionRect(start: XYPosition, end: XYPosition): SelectionRect {
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  return {
    x,
    y,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
    startX: start.x,
    startY: start.y
  }
}

export function getNodesInSelectionRect(
  nodes: Map<string, InternalNode>,
  rect: Rect,
  mode: SelectionMode = 'partial',
  nodeOrigin: NodeOrigin = [0, 0]
): InternalNode[] {
  return [...nodes.values()].filter((node) => {
    if (node.hidden || node.selectable === false) return false
    const nodeRect = nodeToRect(node, nodeOrigin)
    const area = getRectsOverlappingArea(rect, nodeRect)
    return mode === 'partial' ? area > 0 : area >= nodeRect.width * nodeRect.height
  })
}

export function getSelectionChanges(
  nodes: Map<string, InternalNode>,
  selectedIds: Set<string>
): { id: string; type: 'select'; selected: boolean }[] {
  const changes: { id: string; type: 'select'; selected: boolean }[] = []
  for (const node of nodes.values()) {
    const selected = selectedIds.has(node.id)
    if (!!node.selected !== selected) changes.push({ id: node.id, type: 'select', selected })
  }
  return changes
}

export function getHandleBounds(
  node: InternalNode,
  type: HandleType,
  handleId?: string | null
): HandleBounds | null {
  const measured = node.internals.handleBounds?.[type]
  if (measured?.length) {
    return (handleId ? measured.find((handle) => handle.id === handleId) : measured[0]) ?? null
  }

  const declared = node.handles?.filter((handle) => handle.type === type)
  if (declared?.length) {
    const handle = handleId ? declared.find((item) => item.id === handleId) : declared[0]
    if (handle) return declaredHandleToBounds(node, handle)
  }

  return null
}

export function declaredHandleToBounds(node: InternalNode, handle: NodeHandle): HandleBounds {
  const { width, height } = nodeDimensions(node)
  const handleWidth = handle.width ?? 6
  const handleHeight = handle.height ?? 6
  const center = handleCenter(handle.position, width, height, handle.x, handle.y)
  return {
    id: handle.id ?? null,
    nodeId: node.id,
    type: handle.type,
    position: handle.position,
    x: center.x - handleWidth / 2,
    y: center.y - handleHeight / 2,
    width: handleWidth,
    height: handleHeight
  }
}

export function handleCenter(
  position: Position,
  width: number,
  height: number,
  x?: number,
  y?: number
): XYPosition {
  if (x !== undefined && y !== undefined) return { x, y }
  switch (position) {
    case 'left':
      return { x: 0, y: height / 2 }
    case 'right':
      return { x: width, y: height / 2 }
    case 'top':
      return { x: width / 2, y: 0 }
    case 'bottom':
      return { x: width / 2, y: height }
  }
}

export function getHandlePosition(
  node: InternalNode,
  handle: HandleBounds | null,
  fallbackPosition: Position = 'left',
  center = false
): XYPosition {
  const { width: nodeWidth, height: nodeHeight } = nodeDimensions(node)
  const x = (handle?.x ?? 0) + node.internals.positionAbsolute.x
  const y = (handle?.y ?? 0) + node.internals.positionAbsolute.y
  const width = handle?.width ?? nodeWidth
  const height = handle?.height ?? nodeHeight
  const position = handle?.position ?? fallbackPosition

  if (center) {
    return { x: x + (handle ? width / 2 : nodeWidth / 2), y: y + (handle ? height / 2 : nodeHeight / 2) }
  }

  switch (position) {
    case 'top':
      return { x: x + width / 2, y }
    case 'right':
      return { x: x + width, y: y + height / 2 }
    case 'bottom':
      return { x: x + width / 2, y: y + height }
    case 'left':
    default:
      return { x, y: y + height / 2 }
  }
}

export function getEdgePosition({
  sourceNode,
  targetNode,
  sourceHandle,
  targetHandle,
  fallbackSource = 'right',
  fallbackTarget = 'left',
  connectionMode = 'strict'
}: {
  sourceNode: InternalNode
  targetNode: InternalNode
  sourceHandle?: string | null
  targetHandle?: string | null
  fallbackSource?: Position
  fallbackTarget?: Position
  connectionMode?: 'strict' | 'loose'
}): {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  sourcePosition: Position
  targetPosition: Position
} | null {
  if (!nodeHasDimensions(sourceNode) && !sourceNode.handles?.length) return null
  if (!nodeHasDimensions(targetNode) && !targetNode.handles?.length) return null

  const source = getHandleBounds(sourceNode, 'source', sourceHandle)
  const target =
    getHandleBounds(targetNode, 'target', targetHandle) ??
    (connectionMode === 'loose' ? getHandleBounds(targetNode, 'source', targetHandle) : null)
  const sourcePosition = source?.position ?? fallbackSource
  const targetPosition = target?.position ?? fallbackTarget
  const sourcePoint = getHandlePosition(sourceNode, source, sourcePosition)
  const targetPoint = getHandlePosition(targetNode, target, targetPosition)

  return {
    sourceX: sourcePoint.x,
    sourceY: sourcePoint.y,
    targetX: targetPoint.x,
    targetY: targetPoint.y,
    sourcePosition,
    targetPosition
  }
}

export function getEdgeCenter({
  sourceX,
  sourceY,
  targetX,
  targetY
}: {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
}): [number, number, number, number] {
  const xOffset = Math.abs(targetX - sourceX) / 2
  const centerX = targetX < sourceX ? targetX + xOffset : targetX - xOffset
  const yOffset = Math.abs(targetY - sourceY) / 2
  const centerY = targetY < sourceY ? targetY + yOffset : targetY - yOffset
  return [centerX, centerY, xOffset, yOffset]
}

export function borderPoint(source: Rect, target: Rect): XYPosition {
  const cx = source.x + source.width / 2
  const cy = source.y + source.height / 2
  const tx = target.x + target.width / 2
  const ty = target.y + target.height / 2
  const dx = tx - cx
  const dy = ty - cy

  if (dx === 0 && dy === 0) return { x: cx, y: cy }

  const scale = Math.min(
    dx === 0 ? Infinity : source.width / 2 / Math.abs(dx),
    dy === 0 ? Infinity : source.height / 2 / Math.abs(dy)
  )

  return { x: cx + dx * scale, y: cy + dy * scale }
}

export function borderPosition(rect: Rect, point: XYPosition): Position {
  const left = Math.abs(point.x - rect.x)
  const right = Math.abs(point.x - (rect.x + rect.width))
  const top = Math.abs(point.y - rect.y)
  const bottom = Math.abs(point.y - (rect.y + rect.height))
  const min = Math.min(left, right, top, bottom)
  if (min === left) return 'left'
  if (min === right) return 'right'
  if (min === top) return 'top'
  return 'bottom'
}

export function getFloatingEdgeParams(source: Rect, target: Rect) {
  const sourcePoint = borderPoint(source, target)
  const targetPoint = borderPoint(target, source)
  return {
    sx: sourcePoint.x,
    sy: sourcePoint.y,
    tx: targetPoint.x,
    ty: targetPoint.y,
    sourcePosition: borderPosition(source, sourcePoint),
    targetPosition: borderPosition(target, targetPoint)
  }
}

export function getNodeToolbarTransform(
  nodeRect: Rect,
  viewport: Viewport,
  position: Position = 'top',
  offset = 10,
  align: 'start' | 'center' | 'end' = 'center'
): string {
  let alignmentOffset = 0.5
  if (align === 'start') alignmentOffset = 0
  else if (align === 'end') alignmentOffset = 1

  let pos = [
    (nodeRect.x + nodeRect.width * alignmentOffset) * viewport.zoom + viewport.x,
    nodeRect.y * viewport.zoom + viewport.y - offset
  ]
  let shift = [-100 * alignmentOffset, -100]

  switch (position) {
    case 'right':
      pos = [
        (nodeRect.x + nodeRect.width) * viewport.zoom + viewport.x + offset,
        (nodeRect.y + nodeRect.height * alignmentOffset) * viewport.zoom + viewport.y
      ]
      shift = [0, -100 * alignmentOffset]
      break
    case 'bottom':
      pos[1] = (nodeRect.y + nodeRect.height) * viewport.zoom + viewport.y + offset
      shift[1] = 0
      break
    case 'left':
      pos = [
        nodeRect.x * viewport.zoom + viewport.x - offset,
        (nodeRect.y + nodeRect.height * alignmentOffset) * viewport.zoom + viewport.y
      ]
      shift = [-100, -100 * alignmentOffset]
      break
  }

  return `translate(${pos[0]}px, ${pos[1]}px) translate(${shift[0]}%, ${shift[1]}%)`
}

export function getConnectionId(connection: Connection, prefix = 'edge') {
  return `${prefix}__${connection.source}${connection.sourceHandle ?? ''}-${connection.target}${
    connection.targetHandle ?? ''
  }`
}

export function isInputDOMNode(event: Event): boolean {
  const target = event.target
  return (
    target instanceof HTMLElement &&
    (target.nodeName === 'INPUT' ||
      target.nodeName === 'SELECT' ||
      target.nodeName === 'TEXTAREA' ||
      target.isContentEditable)
  )
}

export function isMacOs(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
}
