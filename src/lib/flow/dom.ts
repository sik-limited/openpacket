import type { HandleType, NodeHandleBounds, Position, Rect } from './types'

export type HandleElement = {
  nodeId: string
  handleId: string | null
  type: HandleType
  position: Position
  element: HTMLElement
}

export function getHandleAtPoint(x: number, y: number): HandleElement | null {
  if (typeof document === 'undefined') return null
  const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-flow-handle]')
  if (!element) return null

  const nodeId = element.dataset.nodeid
  const type = element.dataset.handletype as HandleType | undefined
  const position = element.dataset.handlepos as Position | undefined
  if (!nodeId || !type || !position) return null

  return {
    nodeId,
    handleId: element.dataset.handleid || null,
    type,
    position,
    element
  }
}

export function getNodeElement(id: string): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return document.querySelector<HTMLElement>(`[data-flow-node="${CSS.escape(id)}"]`)
}

export function measureNodeElement(element: HTMLElement, zoom: number, nodeId: string) {
  const rect = element.getBoundingClientRect()
  const width = rect.width / zoom
  const height = rect.height / zoom
  const source: NodeHandleBounds['source'] = []
  const target: NodeHandleBounds['target'] = []

  for (const handle of element.querySelectorAll<HTMLElement>('[data-flow-handle]')) {
    const handleRect = handle.getBoundingClientRect()
    const type = handle.dataset.handletype as HandleType | undefined
    const position = handle.dataset.handlepos as Position | undefined
    if (!type || !position) continue

    const bounds = {
      id: handle.dataset.handleid || null,
      nodeId,
      connectableEnd: handle.dataset.connectableEnd !== 'false',
      type,
      position,
      x: (handleRect.left - rect.left) / zoom,
      y: (handleRect.top - rect.top) / zoom,
      width: handleRect.width / zoom,
      height: handleRect.height / zoom
    }
    if (type === 'source') source.push(bounds)
    else target.push(bounds)
  }

  return {
    dimensions: { width, height },
    handleBounds: { source, target }
  }
}

export function handleBoundsFromElement(
  element: HTMLElement,
  nodeElement: HTMLElement,
  nodeId: string,
  zoom: number,
  type: HandleType,
  position: Position,
  id: string | null
) {
  const nodeRect = nodeElement.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  return {
    id,
    nodeId,
    type,
    position,
    x: (rect.left - nodeRect.left) / zoom,
    y: (rect.top - nodeRect.top) / zoom,
    width: rect.width / zoom,
    height: rect.height / zoom
  }
}

export function getElementRect(element: HTMLElement): Rect {
  const rect = element.getBoundingClientRect()
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

export function getEventPosition(event: MouseEvent | PointerEvent | TouchEvent, container: HTMLElement) {
  const rect = container.getBoundingClientRect()
  const point = 'touches' in event ? event.touches[0] : event
  return { x: point.clientX - rect.left, y: point.clientY - rect.top }
}

export function hasSelector(target: EventTarget | null, selector: string, root: Element): boolean {
  let current = target as Element | null
  while (current) {
    if (current.matches?.(selector)) return true
    if (current === root) return false
    current = current.parentElement
  }
  return false
}

export function isInteractive(target: EventTarget | null) {
  return (
    target instanceof Element &&
    ((target instanceof HTMLElement && target.isContentEditable) ||
      !!target.closest(
        'input, textarea, select, button, a[href], [role="textbox"], [contenteditable="true"], .nodrag'
      ))
  )
}
