import { clamp } from './geometry.ts'
import type { CoordinateExtent, Rect, XYPosition } from './types.ts'

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export type ResizeOptions = {
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  maxHeight?: number
  keepAspectRatio?: boolean
  extent?: CoordinateExtent
  groupRect?: Rect
}

export function resizeRect(
  start: Rect,
  pointerStart: XYPosition,
  pointer: XYPosition,
  handle: ResizeHandle,
  {
    minWidth = 10,
    minHeight = 10,
    maxWidth = Number.MAX_VALUE,
    maxHeight = Number.MAX_VALUE,
    keepAspectRatio = false,
    extent,
    groupRect
  }: ResizeOptions = {}
): Rect {
  const west = handle.includes('w')
  const east = handle.includes('e')
  const north = handle.includes('n')
  const south = handle.includes('s')

  const dx = pointer.x - pointerStart.x
  const dy = pointer.y - pointerStart.y

  let width = start.width
  let height = start.height

  if (east) width = start.width + dx
  if (west) width = start.width - dx
  if (south) height = start.height + dy
  if (north) height = start.height - dy

  width = clamp(width, minWidth, maxWidth)
  height = clamp(height, minHeight, maxHeight)

  if (keepAspectRatio) {
    const ratio = start.width / start.height || 1
    const horizontal = east || west
    const vertical = north || south

    if (horizontal && vertical) {
      // Pick the dimension that moved farther from the start and derive the other.
      const widthDelta = Math.abs(width - start.width)
      const heightDelta = Math.abs(height - start.height)
      if (widthDelta >= heightDelta) height = clamp(width / ratio, minHeight, maxHeight)
      else width = clamp(height * ratio, minWidth, maxWidth)
    } else if (horizontal) {
      height = clamp(width / ratio, minHeight, maxHeight)
    } else if (vertical) {
      width = clamp(height * ratio, minWidth, maxWidth)
    }
  }

  let x = east ? start.x : start.x + start.width - width
  let y = south ? start.y : start.y + start.height - height

  if (keepAspectRatio && !north && !south) y = start.y + (start.height - height) / 2
  if (keepAspectRatio && !east && !west) x = start.x + (start.width - width) / 2

  if (extent) {
    x = clamp(x, extent[0][0], extent[1][0] - width)
    y = clamp(y, extent[0][1], extent[1][1] - height)
  }

  if (groupRect) {
    x = clamp(x, groupRect.x, groupRect.x + groupRect.width - width)
    y = clamp(y, groupRect.y, groupRect.y + groupRect.height - height)
  }

  return { x, y, width, height }
}
