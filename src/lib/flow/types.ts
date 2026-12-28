export type XYPosition = { x: number; y: number }
export type Dimensions = { width: number; height: number }
export type Rect = XYPosition & Dimensions
export type Box = { x: number; y: number; x2: number; y2: number }

export type Position = 'left' | 'right' | 'top' | 'bottom'
export type HandleType = 'source' | 'target'
export type NodeOrigin = [number, number]
export type ZIndexMode = 'auto' | 'basic' | 'manual'
export type PositionMode = 'absolute' | 'parent-relative'
export type SelectionMode = 'partial' | 'full'
export type SnapGrid = [number, number]
export type CoordinateExtent = [[number, number], [number, number]]
export type Transform = [number, number, number]

export type Viewport = {
  x: number
  y: number
  zoom: number
}

export type Padding =
  | number
  | `${number}px`
  | `${number}%`
  | {
      top?: number | `${number}px` | `${number}%`
      right?: number | `${number}px` | `${number}%`
      bottom?: number | `${number}px` | `${number}%`
      left?: number | `${number}px` | `${number}%`
      x?: number | `${number}px` | `${number}%`
      y?: number | `${number}px` | `${number}%`
    }

export type SelectionRect = Rect & {
  startX: number
  startY: number
}

export type HandleBounds = {
  connectableEnd?: boolean
  id?: string | null
  nodeId: string
  x: number
  y: number
  position: Position
  type: HandleType
  width: number
  height: number
}

export type NodeHandle = Omit<HandleBounds, 'nodeId' | 'width' | 'height'> & {
  width?: number
  height?: number
}

export type NodeHandleBounds = {
  source: HandleBounds[] | null
  target: HandleBounds[] | null
}

export type EdgeMarker = {
  type: 'arrow' | 'arrowclosed' | string
  color?: string | null
  width?: number
  height?: number
  markerUnits?: string
  orient?: string
  strokeWidth?: number
}

export type EdgeMarkerType = string | EdgeMarker

export type MarkerProps = EdgeMarker & { id: string }

export type Connection = {
  source: string
  target: string
  sourceHandle: string | null
  targetHandle: string | null
}

export type NodeConnection = Connection & { edgeId: string }

export type FlowNode<Data extends Record<string, unknown> = Record<string, unknown>> = {
  id: string
  position: XYPosition
  data?: Data
  type?: string
  width?: number
  height?: number
  initialWidth?: number
  initialHeight?: number
  measured?: Partial<Dimensions>
  sourcePosition?: Position
  targetPosition?: Position
  selected?: boolean
  dragging?: boolean
  resizing?: boolean
  draggable?: boolean
  selectable?: boolean
  connectable?: boolean
  deletable?: boolean
  hidden?: boolean
  parentId?: string
  extent?: 'parent' | CoordinateExtent | null
  expandParent?: boolean
  origin?: NodeOrigin
  zIndex?: number
  handles?: NodeHandle[]
  dragHandle?: string
  ariaLabel?: string
  ariaRole?: string
  class?: string
  style?: string
  domAttributes?: Record<string, string | number | boolean | undefined>
}

export type InternalNodeInternals = {
  positionAbsolute: XYPosition
  z: number
  userNode: FlowNode
  handleBounds?: NodeHandleBounds
  isParent: boolean
  rootParentIndex?: number
}

export type InternalNode<NodeType extends FlowNode = FlowNode> = Omit<NodeType, 'measured'> & {
  measured: Partial<Dimensions>
  internals: InternalNodeInternals
}

export type NodeProps<NodeType extends FlowNode = FlowNode> = Pick<
  NodeType,
  'id' | 'data' | 'width' | 'height' | 'parentId' | 'type' | 'sourcePosition' | 'targetPosition'
> &
  Required<Pick<NodeType, 'dragging' | 'selected' | 'selectable' | 'deletable' | 'draggable'>> & {
    isConnectable: boolean
    positionAbsoluteX: number
    positionAbsoluteY: number
    zIndex: number
  }

export type FlowEdge<Data extends Record<string, unknown> = Record<string, unknown>> = {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  type?: string
  label?: string
  data?: Data
  animated?: boolean
  hidden?: boolean
  selected?: boolean
  selectable?: boolean
  deletable?: boolean
  markerStart?: EdgeMarkerType
  markerEnd?: EdgeMarkerType
  zIndex?: number
  interactionWidth?: number
  pathOptions?: {
    curvature?: number
    offset?: number
    borderRadius?: number
    stepPosition?: number
    centerX?: number
    centerY?: number
  }
  class?: string
  style?: string
  labelStyle?: string
  ariaLabel?: string
}

export type EdgePosition = {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  sourcePosition: Position
  targetPosition: Position
}

export type EdgeLayouted<EdgeType extends FlowEdge = FlowEdge> = FlowEdge &
  EdgeType &
  EdgePosition & {
    sourceNode: InternalNode
    targetNode: InternalNode
  }

export type EdgeProps<EdgeType extends FlowEdge = FlowEdge> = Pick<
  EdgeType,
  'id' | 'source' | 'target' | 'data' | 'label' | 'style' | 'labelStyle'
> & {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  sourcePosition: Position
  targetPosition: Position
  animated: boolean
  selected: boolean
  selectable: boolean
  deletable: boolean
  isConnectable: boolean
  sourceHandleId: string | null
  targetHandleId: string | null
  markerStart: string
  markerEnd: string
  interactionWidth: number
}

export type NodeChange<NodeType extends FlowNode = FlowNode> =
  | { type: 'position'; id: string; position?: XYPosition; positionAbsolute?: XYPosition; dragging?: boolean }
  | {
      type: 'dimensions'
      id: string
      dimensions?: Dimensions
      resizing?: boolean
      setAttributes?: boolean | 'width' | 'height'
    }
  | { type: 'select'; id: string; selected: boolean }
  | { type: 'remove'; id: string }
  | { type: 'add'; id: string; item: NodeType; index?: number }
  | { type: 'replace'; id: string; item: NodeType }
  | { type: 'update'; id: string; item: Partial<NodeType> }
  | { type: 'data'; id: string; data: Partial<NonNullable<NodeType['data']>>; replace?: false }
  | { type: 'data'; id: string; data: NonNullable<NodeType['data']>; replace: true }

export type EdgeChange<EdgeType extends FlowEdge = FlowEdge> =
  | { type: 'select'; id: string; selected: boolean }
  | { type: 'remove'; id: string }
  | { type: 'add'; id: string; item: EdgeType; index?: number }
  | { type: 'replace'; id: string; item: EdgeType }
  | { type: 'update'; id: string; item: Partial<EdgeType> }
  | { type: 'data'; id: string; data: Partial<NonNullable<EdgeType['data']>>; replace?: false }
  | { type: 'data'; id: string; data: NonNullable<EdgeType['data']>; replace: true }

export type NodeEvent<NodeType extends FlowNode = FlowNode> = {
  node: NodeType
  event: MouseEvent | TouchEvent | PointerEvent
}

export type EdgeEvent<EdgeType extends FlowEdge = FlowEdge> = {
  edge: EdgeType
  event: MouseEvent | PointerEvent
}

export type ConnectionState = {
  inProgress: boolean
  isValid: boolean | null
  from: XYPosition | null
  fromNode: InternalNode | null
  fromHandle: HandleBounds | null
  fromPosition: Position | null
  to: XYPosition | null
  toNode: InternalNode | null
  toHandle: HandleBounds | null
  toPosition: Position | null
}

export type FitViewOptions = {
  padding?: Padding
  minZoom?: number
  maxZoom?: number
  includeHiddenNodes?: boolean
}

export type ViewportOptions = {
  duration?: number
  ease?: (t: number) => number
}

export type FlowOptions = {
  minZoom?: number
  maxZoom?: number
  nodeOrigin?: NodeOrigin
  nodeExtent?: CoordinateExtent
  translateExtent?: CoordinateExtent
  positionMode?: PositionMode
  snapGrid?: SnapGrid | null
  selectionMode?: SelectionMode
  zIndexMode?: ZIndexMode
  elevateNodesOnSelect?: boolean
  elevateEdgesOnSelect?: boolean
  nodesDraggable?: boolean
  nodesConnectable?: boolean
  elementsSelectable?: boolean
  nodesFocusable?: boolean
  edgesFocusable?: boolean
  disableKeyboardA11y?: boolean
  nodeDragThreshold?: number
  paneDragThreshold?: number
  connectionRadius?: number
  connectionMode?: 'strict' | 'loose'
  autoPanOnNodeDrag?: boolean
  autoPanOnSelection?: boolean
  autoPanSpeed?: number
  onlyRenderVisibleElements?: boolean
  defaultEdgeOptions?: Partial<FlowEdge>
  defaultMarkerColor?: string | null
  noDragClass?: string
  noPanClass?: string
  onNodesChange?: (changes: NodeChange[]) => void
  onEdgesChange?: (changes: EdgeChange[]) => void
}
