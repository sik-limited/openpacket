import { SvelteMap } from 'svelte/reactivity'
import { applyEdgeChanges, applyNodeChanges } from './changes'
import { addEdge as addEdgeUtil, layoutEdges } from './edges'
import {
  getHandlePosition,
  getInternalNodesBounds,
  getNodesBounds,
  getNodesInside,
  getViewportForBounds,
  nodeToRect
} from './geometry'
import { buildInternalNodes, type NodeMeasurement } from './internal'
import { getChangeParentPatch, getDeleteCascadeIds } from './grouping'
import { createMarkers } from './markers'
import { getDragItems, selectNodesInRect, updateDragItems, type DragItem } from './selection'
import type {
  Connection,
  ConnectionState,
  CoordinateExtent,
  EdgeChange,
  EdgeLayouted,
  FlowEdge,
  FlowNode,
  FlowOptions,
  InternalNode,
  NodeChange,
  SnapGrid,
  Transform,
  Viewport,
  XYPosition
} from './types'

const initialConnection: ConnectionState = {
  inProgress: false,
  isValid: null,
  from: null,
  fromNode: null,
  fromHandle: null,
  fromPosition: null,
  to: null,
  toNode: null,
  toHandle: null,
  toPosition: null
}

export class FlowStore<NodeType extends FlowNode = FlowNode, EdgeType extends FlowEdge = FlowEdge> {
  flowId = $state.raw('flow')
  nodes = $state.raw<NodeType[]>([])
  edges = $state.raw<EdgeType[]>([])
  width = $state.raw(0)
  height = $state.raw(0)
  viewport = $state.raw<Viewport>({ x: 0, y: 0, zoom: 1 })
  options = $state.raw<FlowOptions>({})
  readonly measurements = new SvelteMap<string, NodeMeasurement>()
  connection = $state.raw<ConnectionState>(initialConnection)
  selectionRect = $state.raw<{ x: number; y: number; width: number; height: number } | null>(null)
  dragging = $state.raw(false)
  selectionKeyPressed = $state.raw(false)
  multiSelectionKeyPressed = $state.raw(false)
  ariaLive = $state.raw('')

  private pendingNodeChanges: NodeChange<NodeType>[] = []
  private pendingEdgeChanges: EdgeChange<EdgeType>[] = []
  private nodeChangesQueued = false
  private edgeChangesQueued = false
  private dragItems: Map<string, DragItem> | null = null

  constructor(init: { id?: string; nodes?: NodeType[]; edges?: EdgeType[]; options?: FlowOptions } = {}) {
    this.flowId = init.id ?? 'flow'
    this.nodes = init.nodes ?? []
    this.edges = init.edges ?? []
    this.options = init.options ?? {}
  }

  internal = $derived.by(() =>
    buildInternalNodes(this.nodes, {
      nodeOrigin: this.options.nodeOrigin,
      nodeExtent: this.options.nodeExtent,
      elevateNodesOnSelect: this.options.elevateNodesOnSelect,
      zIndexMode: this.options.zIndexMode,
      positionMode: this.options.positionMode,
      measurements: this.measurements
    })
  )

  nodeLookup = $derived(this.internal.nodeLookup as Map<string, InternalNode<NodeType>>)
  parentLookup = $derived(this.internal.parentLookup)
  nodesInitialized = $derived(this.internal.nodesInitialized)

  selectedNodes = $derived(this.nodes.filter((node) => node.selected))
  selectedNodeIds = $derived(this.selectedNodes.map((node) => node.id))
  selectedEdges = $derived(this.edges.filter((edge) => edge.selected))
  selectedEdgeIds = $derived(this.selectedEdges.map((edge) => edge.id))

  transform = $derived<Transform>([this.viewport.x, this.viewport.y, this.viewport.zoom])

  visibleNodes = $derived.by(() => {
    if (!this.options.onlyRenderVisibleElements || !this.width || !this.height) {
      return this.nodeLookup
    }
    const rect = { x: 0, y: 0, width: this.width, height: this.height }
    const nodes = getNodesInside(this.nodeLookup, rect, this.transform, true)
    return new Map(nodes.map((node) => [node.id, node as InternalNode<NodeType>]))
  })

  edgeLayouts = $derived.by(() =>
    layoutEdges({
      edges: this.edges,
      nodeLookup: this.nodeLookup,
      defaultEdgeOptions: this.options.defaultEdgeOptions as Partial<EdgeType>,
      elevateEdgesOnSelect: this.options.elevateEdgesOnSelect,
      zIndexMode: this.options.zIndexMode,
      connectionMode: this.options.connectionMode,
      onlyRenderVisible: this.options.onlyRenderVisibleElements,
      transform: this.transform,
      width: this.width,
      height: this.height
    })
  )

  visibleEdges = $derived(this.edgeLayouts as Map<string, EdgeLayouted<EdgeType>>)

  markers = $derived(
    createMarkers(this.edges, {
      id: this.flowId,
      defaultColor: this.options.defaultMarkerColor,
      defaultMarkerStart: this.options.defaultEdgeOptions?.markerStart,
      defaultMarkerEnd: this.options.defaultEdgeOptions?.markerEnd
    })
  )

  bounds = $derived(getInternalNodesBounds(this.nodeLookup))

  setNodes(nodes: NodeType[]) {
    const keep = new Set(nodes.map((n) => n.id))
    for (const id of this.measurements.keys()) if (!keep.has(id)) this.measurements.delete(id)
    this.nodes = nodes
    return this
  }

  setEdges(edges: EdgeType[]) {
    this.edges = edges
    return this
  }

  setOptions(options: FlowOptions) {
    this.options = { ...this.options, ...options }
    return this
  }

  setViewport(viewport: Viewport) {
    this.viewport = viewport
    return this
  }

  setSize(width: number, height: number) {
    this.width = width
    this.height = height
    return this
  }

  fitView(
    options: { padding?: number; minZoom?: number; maxZoom?: number; includeHiddenNodes?: boolean } = {}
  ) {
    const nodes = [...this.nodeLookup.values()].filter((node) => options.includeHiddenNodes || !node.hidden)
    const bounds = getNodesBounds(nodes)
    if (!bounds.width || !bounds.height || !this.width || !this.height) return this.viewport

    this.viewport = getViewportForBounds(
      bounds,
      this.width,
      this.height,
      options.minZoom ?? this.options.minZoom ?? 0,
      options.maxZoom ?? this.options.maxZoom ?? Number.POSITIVE_INFINITY,
      options.padding ?? 0.05
    )
    return this.viewport
  }

  centerOnNode(id: string, zoom = this.viewport.zoom) {
    const node = this.nodeLookup.get(id)
    if (!node) return this.viewport
    const rect = nodeToRect(node)
    this.viewport = {
      zoom,
      x: this.width / 2 - (rect.x + rect.width / 2) * zoom,
      y: this.height / 2 - (rect.y + rect.height / 2) * zoom
    }
    return this.viewport
  }

  measureNode(
    id: string,
    dimensions: { width: number; height: number },
    handleBounds?: NodeMeasurement['handleBounds']
  ) {
    this.measurements.set(id, { dimensions, handleBounds })
  }

  getNode(id: string) {
    return this.nodes.find((node) => node.id === id)
  }

  getInternalNode(id: string) {
    return this.nodeLookup.get(id)
  }

  getEdge(id: string) {
    return this.edges.find((edge) => edge.id === id)
  }

  getViewportBounds() {
    return {
      x: -this.viewport.x / this.viewport.zoom,
      y: -this.viewport.y / this.viewport.zoom,
      width: this.width / this.viewport.zoom,
      height: this.height / this.viewport.zoom
    }
  }

  getNodesBounds() {
    return this.bounds
  }

  selectNode(id: string, additive = false) {
    const selected = additive
      ? this.selectedNodeIds.includes(id)
        ? this.selectedNodeIds.filter((item) => item !== id)
        : [...this.selectedNodeIds, id]
      : [id]
    this.applySelection(selected, additive ? this.selectedEdgeIds : [])
  }

  selectNodes(ids: string[], additive = false) {
    const selected = additive ? [...new Set([...this.selectedNodeIds, ...ids])] : ids
    this.applySelection(selected, additive ? this.selectedEdgeIds : [])
  }

  selectEdge(id: string, additive = false) {
    const selected = additive
      ? this.selectedEdgeIds.includes(id)
        ? this.selectedEdgeIds.filter((item) => item !== id)
        : [...this.selectedEdgeIds, id]
      : [id]
    this.applySelection(additive ? this.selectedNodeIds : [], selected)
  }

  clearSelection() {
    this.applySelection([], [])
  }

  selectAll() {
    this.applySelection(
      this.nodes
        .filter((node) => !node.hidden && (node.selectable ?? this.options.elementsSelectable) !== false)
        .map((node) => node.id),
      this.edges
        .filter((edge) => !edge.hidden && (edge.selectable ?? this.options.elementsSelectable) !== false)
        .map((edge) => edge.id)
    )
  }

  selectInRect(
    rect: { x: number; y: number; width: number; height: number },
    mode: 'partial' | 'full' = 'partial'
  ) {
    const ids = selectNodesInRect(this.nodeLookup, rect, mode).filter(
      (id) => (this.nodeLookup.get(id)?.selectable ?? this.options.elementsSelectable) !== false
    )
    this.applySelection(ids, [])
    return ids
  }

  private applySelection(nodeIds: string[], edgeIds: string[]) {
    const nodeSet = new Set(nodeIds)
    const edgeSet = new Set(edgeIds)
    const nodeChanges: NodeChange<NodeType>[] = []
    const edgeChanges: EdgeChange<EdgeType>[] = []

    for (const node of this.nodes) {
      const selected = nodeSet.has(node.id)
      if (!!node.selected !== selected) {
        nodeChanges.push({ type: 'select', id: node.id, selected })
      }
    }
    for (const edge of this.edges) {
      const selected = edgeSet.has(edge.id)
      if (!!edge.selected !== selected) {
        edgeChanges.push({ type: 'select', id: edge.id, selected })
      }
    }

    if (nodeChanges.length) this.queueNodeChanges(nodeChanges)
    if (edgeChanges.length) this.queueEdgeChanges(edgeChanges)
  }

  queueNodeChanges(changes: NodeChange<NodeType>[]) {
    if (!changes.length) return
    this.pendingNodeChanges.push(...changes)
    if (this.nodeChangesQueued) return
    this.nodeChangesQueued = true
    queueMicrotask(() => this.flushNodeChanges())
  }

  queueEdgeChanges(changes: EdgeChange<EdgeType>[]) {
    if (!changes.length) return
    this.pendingEdgeChanges.push(...changes)
    if (this.edgeChangesQueued) return
    this.edgeChangesQueued = true
    queueMicrotask(() => this.flushEdgeChanges())
  }

  flushNodeChanges() {
    this.nodeChangesQueued = false
    if (!this.pendingNodeChanges.length) return
    const changes = this.pendingNodeChanges
    this.pendingNodeChanges = []
    for (const change of changes) if (change.type === 'remove') this.measurements.delete(change.id)
    this.nodes = applyNodeChanges(this.nodes, changes)
    this.options.onNodesChange?.(changes)
  }

  flushEdgeChanges() {
    this.edgeChangesQueued = false
    if (!this.pendingEdgeChanges.length) return
    const changes = this.pendingEdgeChanges
    this.pendingEdgeChanges = []
    this.edges = applyEdgeChanges(this.edges, changes)
    this.options.onEdgesChange?.(changes)
  }

  updateNode(id: string, patch: Partial<NodeType>) {
    if (this.getNode(id)) {
      this.queueNodeChanges([{ type: 'update', id, item: patch }])
      this.flushNodeChanges()
    }
  }

  updateEdge(id: string, patch: Partial<EdgeType>) {
    if (this.getEdge(id)) {
      this.queueEdgeChanges([{ type: 'update', id, item: patch }])
      this.flushEdgeChanges()
    }
  }

  addEdge(connection: Connection | EdgeType, options: { type?: string; data?: EdgeType['data'] } = {}) {
    this.flushEdgeChanges()
    const next = addEdgeUtil(connection, this.edges, options)
    if (next.length !== this.edges.length) {
      this.edges = next
      const item = next[next.length - 1]
      this.options.onEdgesChange?.([{ type: 'add', id: item.id, item }])
    }
  }

  moveSelectedNodes(delta: XYPosition) {
    const items = getDragItems({
      nodeLookup: this.nodeLookup,
      nodesDraggable: this.options.nodesDraggable,
      positionMode: this.options.positionMode,
      pointer: { x: 0, y: 0 }
    })
    const changes = updateDragItems(items, delta, { nodeExtent: this.options.nodeExtent })
    this.queueNodeChanges(changes.map(({ id, position }) => ({ type: 'position', id, position })))
    this.flushNodeChanges()
  }

  startDrag(
    nodeId: string,
    pointer: XYPosition,
    options: { additive?: boolean; snapGrid?: SnapGrid | null; nodeExtent?: CoordinateExtent } = {}
  ) {
    const grabbed = this.nodeLookup.get(nodeId)
    const onlyDragNode = !(options.additive ?? this.multiSelectionKeyPressed) && !grabbed?.selected
    this.dragItems = getDragItems({
      nodeLookup: this.nodeLookup as Map<string, InternalNode>,
      nodeId,
      selectedIds: new Set(this.selectedNodeIds),
      nodesDraggable: this.options.nodesDraggable,
      onlyDragNode,
      positionMode: this.options.positionMode,
      pointer
    })
    return this.dragItems
  }

  dragNodes(
    pointer: XYPosition,
    options: { snapGrid?: SnapGrid | null; nodeExtent?: CoordinateExtent } = {}
  ) {
    if (!this.dragItems) return []
    const changes = updateDragItems(this.dragItems, pointer, options)
    this.queueNodeChanges(
      changes.map((change) => ({
        type: 'position',
        id: change.id,
        position: change.position,
        dragging: true
      }))
    )
    return changes
  }

  endDrag() {
    const items = this.dragItems
    this.dragItems = null
    if (!items) return
    this.flushNodeChanges()
    const done: NodeChange<NodeType>[] = []
    for (const id of items.keys()) {
      const node = this.nodeLookup.get(id)
      if (node?.dragging) done.push({ type: 'position', id, position: node.position, dragging: false })
    }
    this.queueNodeChanges(done)
    this.flushNodeChanges()
  }

  deleteElements({
    nodes = [],
    edges = [],
    cascade = true
  }: {
    nodes?: (NodeType | { id: string })[]
    edges?: (EdgeType | { id: string })[]
    cascade?: boolean
  } = {}) {
    this.flushNodeChanges()
    this.flushEdgeChanges()
    const before = this.nodeLookup
    const requested = nodes.map((node) => node.id)
    const deletedNodeIds = cascade
      ? getDeleteCascadeIds(this.nodes, requested)
      : new Set(
          this.nodes
            .filter((node) => requested.includes(node.id) && node.deletable !== false)
            .map((node) => node.id)
        )
    const edgeIds = new Set(edges.map((edge) => edge.id))
    const nodeChanges: NodeChange<NodeType>[] = []
    for (const node of this.nodes) {
      if (deletedNodeIds.has(node.id)) {
        nodeChanges.push({ type: 'remove', id: node.id })
        this.measurements.delete(node.id)
      } else if (node.parentId && deletedNodeIds.has(node.parentId)) {
        // Surviving children of a removed group become roots in the same visual position.
        const patch = getChangeParentPatch(
          before.get(node.id)!,
          null,
          before,
          this.options.nodeOrigin,
          this.options.positionMode
        )!
        const item = { ...node, position: patch.position }
        delete item.parentId
        if (item.extent === 'parent') delete item.extent
        nodeChanges.push({ type: 'replace', id: node.id, item })
      }
    }
    const edgeChanges: EdgeChange<EdgeType>[] = []
    for (const edge of this.edges) {
      if (
        deletedNodeIds.has(edge.source) ||
        deletedNodeIds.has(edge.target) ||
        (edgeIds.has(edge.id) && edge.deletable !== false)
      )
        edgeChanges.push({ type: 'remove', id: edge.id })
    }
    // Both snapshots must agree before notifying external persistence.
    if (nodeChanges.length) this.nodes = applyNodeChanges(this.nodes, nodeChanges)
    if (edgeChanges.length) this.edges = applyEdgeChanges(this.edges, edgeChanges)
    if (nodeChanges.length) this.options.onNodesChange?.(nodeChanges)
    if (edgeChanges.length) this.options.onEdgesChange?.(edgeChanges)
  }

  setSelectionRect(rect: { x: number; y: number; width: number; height: number } | null) {
    this.selectionRect = rect
  }

  announce(message: string) {
    this.ariaLive = message
  }

  startConnection(from: {
    node: InternalNode
    handle: ConnectionState['fromHandle']
    position: ConnectionState['fromPosition']
  }) {
    this.connection = {
      ...initialConnection,
      inProgress: true,
      from: from.handle ? getHandlePosition(from.node, from.handle, from.position ?? 'left', true) : null,
      fromNode: from.node,
      fromHandle: from.handle,
      fromPosition: from.position
    }
  }

  updateConnection(update: Partial<ConnectionState>) {
    this.connection = { ...this.connection, ...update }
  }

  endConnection() {
    this.connection = initialConnection
  }
}

export function createFlowStore<
  NodeType extends FlowNode = FlowNode,
  EdgeType extends FlowEdge = FlowEdge
>(init?: { id?: string; nodes?: NodeType[]; edges?: EdgeType[]; options?: FlowOptions }) {
  return new FlowStore<NodeType, EdgeType>(init)
}
