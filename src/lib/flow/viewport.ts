import { clamp } from './geometry.ts'
import type { Rect, Viewport, XYPosition } from './types'

export const DEFAULT_MIN_ZOOM = 0.5
export const DEFAULT_MAX_ZOOM = 2
export const ZOOM_STEP = 1.2

export function panBy(viewport: Viewport, delta: XYPosition): Viewport {
  return { ...viewport, x: viewport.x + delta.x, y: viewport.y + delta.y }
}

export function zoomAtPoint(
  viewport: Viewport,
  factor: number,
  point: XYPosition,
  minZoom = 0,
  maxZoom = Number.POSITIVE_INFINITY
): Viewport {
  const zoom = clamp(viewport.zoom * factor, minZoom, maxZoom)
  const ratio = zoom / viewport.zoom
  return {
    zoom,
    x: point.x - (point.x - viewport.x) * ratio,
    y: point.y - (point.y - viewport.y) * ratio
  }
}

export function setZoom(
  viewport: Viewport,
  zoom: number,
  center: XYPosition,
  minZoom = 0,
  maxZoom = Number.POSITIVE_INFINITY
): Viewport {
  const next = clamp(zoom, minZoom, maxZoom)
  if (next === viewport.zoom) return viewport
  return zoomAtPoint(viewport, next / viewport.zoom, center, minZoom, maxZoom)
}

export function zoomIn(viewport: Viewport, center: XYPosition, min = 0, max = Number.POSITIVE_INFINITY) {
  return zoomAtPoint(viewport, ZOOM_STEP, center, min, max)
}

export function zoomOut(viewport: Viewport, center: XYPosition, min = 0, max = Number.POSITIVE_INFINITY) {
  return zoomAtPoint(viewport, 1 / ZOOM_STEP, center, min, max)
}

export function centerOn(
  viewport: Viewport,
  point: XYPosition,
  width: number,
  height: number,
  zoom = viewport.zoom
): Viewport {
  return {
    zoom,
    x: width / 2 - point.x * zoom,
    y: height / 2 - point.y * zoom
  }
}

export function centerOnRect(rect: Rect, width: number, height: number, zoom = 1): Viewport {
  return centerOn(
    { x: 0, y: 0, zoom },
    { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
    width,
    height,
    zoom
  )
}

export function wheelDelta(event: WheelEvent, isMac = false) {
  const factor = event.ctrlKey && isMac ? 10 : 1
  return -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002) * factor
}

export function zoomFromWheel(
  viewport: Viewport,
  event: WheelEvent,
  point: XYPosition,
  isMac = false,
  minZoom = 0.001,
  maxZoom = Number.MAX_SAFE_INTEGER
) {
  return zoomAtPoint(viewport, Math.exp(wheelDelta(event, isMac)), point, Math.max(0.001, minZoom), maxZoom)
}

export function isScreenPointInside(
  point: XYPosition,
  bounds: { width: number; height: number },
  margin = 0
) {
  return (
    point.x >= margin &&
    point.y >= margin &&
    point.x <= bounds.width - margin &&
    point.y <= bounds.height - margin
  )
}
