import type { EdgeChange, FlowEdge, FlowNode, NodeChange, XYPosition } from './types'

export type AnyElement = FlowNode | FlowEdge

export class Changeset<ChangeType extends { id: string }> {
  private changes = new Map<string, ChangeType[]>()

  add(changes: ChangeType[] | ChangeType) {
    for (const change of Array.isArray(changes) ? changes : [changes]) {
      const list = this.changes.get(change.id)
      if (list) list.push(change)
      else this.changes.set(change.id, [change])
    }
    return this
  }

  get(id: string): ChangeType[] {
    return this.changes.get(id) ?? []
  }

  get ids() {
    return [...this.changes.keys()]
  }

  get size() {
    let size = 0
    for (const list of this.changes.values()) size += list.length
    return size
  }

  isEmpty() {
    return this.changes.size === 0
  }

  clear() {
    this.changes.clear()
  }
}

export function addChange<NodeType extends FlowNode>(item: NodeType, index?: number): NodeChange<NodeType> {
  return { type: 'add', id: item.id, item, index }
}

export function positionChange(id: string, position: XYPosition, dragging?: boolean): NodeChange {
  return { type: 'position', id, position, dragging }
}

export function dimensionsChange(
  id: string,
  dimensions: { width: number; height: number },
  options: { resizing?: boolean; setAttributes?: boolean | 'width' | 'height' } = {}
): NodeChange {
  return { type: 'dimensions', id, dimensions, ...options }
}

export function selectionChange(id: string, selected: boolean): NodeChange {
  return { type: 'select', id, selected }
}

export function removeChange(id: string): NodeChange {
  return { type: 'remove', id }
}

export function updateChange<NodeType extends FlowNode>(
  id: string,
  item: Partial<NodeType>
): NodeChange<NodeType> {
  return { type: 'update', id, item }
}

export function dataChange<NodeType extends FlowNode>(
  id: string,
  data: NonNullable<NodeType['data']>,
  replace = false
): NodeChange<NodeType> {
  return replace
    ? { type: 'data', id, data, replace: true }
    : { type: 'data', id, data: data as Partial<NonNullable<NodeType['data']>>, replace: false }
}

export function applyNodeChanges<NodeType extends FlowNode>(
  nodes: NodeType[],
  changes: NodeChange<NodeType>[] | Changeset<NodeChange<NodeType>>
): NodeType[] {
  return applyChanges(nodes, changes, applyNodeChange)
}

export function applyEdgeChanges<EdgeType extends FlowEdge>(
  edges: EdgeType[],
  changes: EdgeChange<EdgeType>[] | Changeset<EdgeChange<EdgeType>>
): EdgeType[] {
  return applyChanges(edges, changes, applyEdgeChange)
}

function applyChanges<ElementType extends AnyElement, ChangeType extends { id: string; type: string }>(
  previous: ElementType[],
  changes: ChangeType[] | Changeset<ChangeType>,
  apply: (element: ElementType, change: ChangeType) => void
): ElementType[] {
  const changeset = changes instanceof Changeset ? changes : new Changeset<ChangeType>().add(changes)

  const added = changeset.ids
    .map((id) => changeset.get(id).find((change) => change.type === 'add'))
    .filter((change): change is ChangeType & { item: ElementType } => !!change && 'item' in change)
    .map((change) => change.item)

  const addedIds = new Set(added.map((element) => element.id))
  const result: ElementType[] = []

  for (const collection of [previous, added]) {
    elements: for (const element of collection) {
      if (collection === added && !addedIds.has(element.id)) continue

      const elementChanges = changeset.get(element.id)
      if (!elementChanges.length) {
        result.push(element)
        addedIds.delete(element.id)
        continue
      }

      let next = { ...element }
      for (const change of elementChanges) {
        if (change.type === 'remove') {
          addedIds.delete(element.id)
          continue elements
        }
        if (change.type === 'replace' && 'item' in change) {
          next = { ...(change.item as ElementType) }
          continue
        }
        apply(next, change)
      }

      result.push(next)
      addedIds.delete(element.id)
    }
  }

  return result
}

function applyNodeChange(node: FlowNode, change: NodeChange) {
  switch (change.type) {
    case 'select':
      node.selected = change.selected
      break
    case 'position':
      if (change.position) node.position = change.position
      if (typeof change.dragging !== 'undefined') node.dragging = change.dragging
      break
    case 'dimensions':
      if (change.dimensions) {
        node.measured = { ...change.dimensions }
        if (change.setAttributes === true || change.setAttributes === 'width')
          node.width = change.dimensions.width
        if (change.setAttributes === true || change.setAttributes === 'height')
          node.height = change.dimensions.height
      }
      if (typeof change.resizing === 'boolean') node.resizing = change.resizing
      break
    case 'update':
      Object.assign(node, change.item)
      break
    case 'data':
      if (change.replace) node.data = change.data as FlowNode['data']
      else node.data = { ...node.data, ...change.data }
      break
  }
}

function applyEdgeChange(edge: FlowEdge, change: EdgeChange) {
  switch (change.type) {
    case 'select':
      edge.selected = change.selected
      break
    case 'update':
      Object.assign(edge, change.item)
      break
    case 'data':
      if (change.replace) edge.data = change.data as FlowEdge['data']
      else edge.data = { ...edge.data, ...change.data }
      break
  }
}

export type ChangeQueue<ElementType extends AnyElement, ChangeType extends { id: string }> = {
  queue: (changes: ChangeType[]) => void
  flush: () => ElementType[]
  readonly pending: number
}

export function createChangeQueue<ElementType extends AnyElement, ChangeType extends { id: string }>(
  getElements: () => ElementType[],
  apply: (elements: ElementType[], changes: ChangeType[]) => ElementType[],
  setElements: (elements: ElementType[]) => void,
  onChange?: (changes: ChangeType[]) => void
): ChangeQueue<ElementType, ChangeType> {
  let pending: ChangeType[] = []
  let scheduled = false

  const flush = () => {
    scheduled = false
    if (!pending.length) return getElements()
    const changes = pending
    pending = []
    onChange?.(changes)
    const next = apply(getElements(), changes)
    setElements(next)
    return next
  }

  return {
    queue(changes) {
      pending.push(...changes)
      if (!scheduled) {
        scheduled = true
        queueMicrotask(flush)
      }
    },
    flush,
    get pending() {
      return pending.length
    }
  }
}
