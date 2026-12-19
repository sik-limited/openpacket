import { getEdgeCenter } from './geometry.ts'
import type { Position, XYPosition } from './types'

export type PathResult = [path: string, labelX: number, labelY: number, offsetX: number, offsetY: number]

export type GetBezierPathParams = {
  sourceX: number
  sourceY: number
  sourcePosition?: Position
  targetX: number
  targetY: number
  targetPosition?: Position
  curvature?: number
}

export type GetSmoothStepPathParams = {
  sourceX: number
  sourceY: number
  sourcePosition?: Position
  targetX: number
  targetY: number
  targetPosition?: Position
  borderRadius?: number
  centerX?: number
  centerY?: number
  offset?: number
  stepPosition?: number
}

export type GetStraightPathParams = {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
}

const handleDirections: Record<Position, XYPosition> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 }
}

function getDirection({
  source,
  sourcePosition = 'bottom',
  target
}: {
  source: XYPosition
  sourcePosition: Position
  target: XYPosition
}): XYPosition {
  if (sourcePosition === 'left' || sourcePosition === 'right') {
    return source.x < target.x ? { x: 1, y: 0 } : { x: -1, y: 0 }
  }
  return source.y < target.y ? { x: 0, y: 1 } : { x: 0, y: -1 }
}

function distance(a: XYPosition, b: XYPosition) {
  return Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2)
}

function isBetween(a: XYPosition, b: XYPosition, c: XYPosition) {
  return (
    (a.x === b.x && b.x === c.x && (b.y - a.y) * (c.y - b.y) >= 0) ||
    (a.y === b.y && b.y === c.y && (b.x - a.x) * (c.x - b.x) >= 0)
  )
}

export function getBezierEdgeCenter({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourceControlX,
  sourceControlY,
  targetControlX,
  targetControlY
}: {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  sourceControlX: number
  sourceControlY: number
  targetControlX: number
  targetControlY: number
}): [number, number, number, number] {
  // cubic bezier t=0.5 midpoint
  const centerX = sourceX * 0.125 + sourceControlX * 0.375 + targetControlX * 0.375 + targetX * 0.125
  const centerY = sourceY * 0.125 + sourceControlY * 0.375 + targetControlY * 0.375 + targetY * 0.125
  return [centerX, centerY, Math.abs(centerX - sourceX), Math.abs(centerY - sourceY)]
}

function calculateControlOffset(distanceToTarget: number, curvature: number) {
  return distanceToTarget >= 0 ? 0.5 * distanceToTarget : curvature * 25 * Math.sqrt(-distanceToTarget)
}

function getControlWithCurvature({
  position,
  x1,
  y1,
  x2,
  y2,
  curvature
}: {
  position: Position
  x1: number
  y1: number
  x2: number
  y2: number
  curvature: number
}): [number, number] {
  switch (position) {
    case 'left':
      return [x1 - calculateControlOffset(x1 - x2, curvature), y1]
    case 'right':
      return [x1 + calculateControlOffset(x2 - x1, curvature), y1]
    case 'top':
      return [x1, y1 - calculateControlOffset(y1 - y2, curvature)]
    case 'bottom':
    default:
      return [x1, y1 + calculateControlOffset(y2 - y1, curvature)]
  }
}

export function getBezierPath({
  sourceX,
  sourceY,
  sourcePosition = 'bottom',
  targetX,
  targetY,
  targetPosition = 'top',
  curvature = 0.25
}: GetBezierPathParams): PathResult {
  const [sourceControlX, sourceControlY] = getControlWithCurvature({
    position: sourcePosition,
    x1: sourceX,
    y1: sourceY,
    x2: targetX,
    y2: targetY,
    curvature
  })
  const [targetControlX, targetControlY] = getControlWithCurvature({
    position: targetPosition,
    x1: targetX,
    y1: targetY,
    x2: sourceX,
    y2: sourceY,
    curvature
  })
  const [labelX, labelY, offsetX, offsetY] = getBezierEdgeCenter({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourceControlX,
    sourceControlY,
    targetControlX,
    targetControlY
  })

  return [
    `M${sourceX},${sourceY} C${sourceControlX},${sourceControlY} ${targetControlX},${targetControlY} ${targetX},${targetY}`,
    labelX,
    labelY,
    offsetX,
    offsetY
  ]
}

export function getSimpleBezierPath({
  sourceX,
  sourceY,
  sourcePosition = 'bottom',
  targetX,
  targetY,
  targetPosition = 'top'
}: GetBezierPathParams): PathResult {
  const control = (position: Position, x1: number, y1: number, x2: number, y2: number) =>
    position === 'left' || position === 'right' ? [0.5 * (x1 + x2), y1] : [x1, 0.5 * (y1 + y2)]

  const [sourceControlX, sourceControlY] = control(sourcePosition, sourceX, sourceY, targetX, targetY)
  const [targetControlX, targetControlY] = control(targetPosition, targetX, targetY, sourceX, sourceY)
  const [labelX, labelY, offsetX, offsetY] = getBezierEdgeCenter({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourceControlX,
    sourceControlY,
    targetControlX,
    targetControlY
  })

  return [
    `M${sourceX},${sourceY} C${sourceControlX},${sourceControlY} ${targetControlX},${targetControlY} ${targetX},${targetY}`,
    labelX,
    labelY,
    offsetX,
    offsetY
  ]
}

export function getStraightPath({ sourceX, sourceY, targetX, targetY }: GetStraightPathParams): PathResult {
  const [labelX, labelY, offsetX, offsetY] = getEdgeCenter({ sourceX, sourceY, targetX, targetY })
  return [`M ${sourceX},${sourceY}L ${targetX},${targetY}`, labelX, labelY, offsetX, offsetY]
}

function getPoints({
  source,
  sourcePosition = 'bottom',
  target,
  targetPosition = 'top',
  center,
  offset,
  stepPosition
}: {
  source: XYPosition
  sourcePosition: Position
  target: XYPosition
  targetPosition: Position
  center: Partial<XYPosition>
  offset: number
  stepPosition: number
}): [XYPosition[], number, number, number, number] {
  const sourceDir = handleDirections[sourcePosition]
  const targetDir = handleDirections[targetPosition]
  const sourceGapped: XYPosition = {
    x: source.x + sourceDir.x * offset,
    y: source.y + sourceDir.y * offset
  }
  const targetGapped: XYPosition = {
    x: target.x + targetDir.x * offset,
    y: target.y + targetDir.y * offset
  }
  const dir = getDirection({ source: sourceGapped, sourcePosition, target: targetGapped })
  const dirAccessor = dir.x !== 0 ? 'x' : 'y'
  const currDir = dir[dirAccessor]

  let points: XYPosition[]
  let centerX: number
  let centerY: number
  const sourceGapOffset = { x: 0, y: 0 }
  const targetGapOffset = { x: 0, y: 0 }

  const [, , defaultOffsetX, defaultOffsetY] = getEdgeCenter({
    sourceX: source.x,
    sourceY: source.y,
    targetX: target.x,
    targetY: target.y
  })

  // opposite handle positions, default case
  if (sourceDir[dirAccessor] * targetDir[dirAccessor] === -1) {
    if (dirAccessor === 'x') {
      centerX = center.x ?? sourceGapped.x + (targetGapped.x - sourceGapped.x) * stepPosition
      centerY = center.y ?? (sourceGapped.y + targetGapped.y) / 2
    } else {
      centerX = center.x ?? (sourceGapped.x + targetGapped.x) / 2
      centerY = center.y ?? sourceGapped.y + (targetGapped.y - sourceGapped.y) * stepPosition
    }

    const verticalSplit: XYPosition[] = [
      { x: centerX, y: sourceGapped.y },
      { x: centerX, y: targetGapped.y }
    ]
    const horizontalSplit: XYPosition[] = [
      { x: sourceGapped.x, y: centerY },
      { x: targetGapped.x, y: centerY }
    ]

    if (sourceDir[dirAccessor] === currDir) {
      points = dirAccessor === 'x' ? verticalSplit : horizontalSplit
    } else {
      points = dirAccessor === 'x' ? horizontalSplit : verticalSplit
    }
  } else {
    const sourceTarget: XYPosition[] = [{ x: sourceGapped.x, y: targetGapped.y }]
    const targetSource: XYPosition[] = [{ x: targetGapped.x, y: sourceGapped.y }]

    if (dirAccessor === 'x') {
      points = sourceDir.x === currDir ? targetSource : sourceTarget
    } else {
      points = sourceDir.y === currDir ? sourceTarget : targetSource
    }

    if (sourcePosition === targetPosition) {
      const diff = Math.abs(source[dirAccessor] - target[dirAccessor])
      if (diff <= offset) {
        const gapOffset = Math.min(offset - 1, offset - diff)
        if (sourceDir[dirAccessor] === currDir) {
          sourceGapOffset[dirAccessor] =
            (sourceGapped[dirAccessor] > source[dirAccessor] ? -1 : 1) * gapOffset
        } else {
          targetGapOffset[dirAccessor] =
            (targetGapped[dirAccessor] > target[dirAccessor] ? -1 : 1) * gapOffset
        }
      }
    }

    // mixed handle positions like right -> bottom
    if (sourcePosition !== targetPosition) {
      const dirAccessorOpposite = dirAccessor === 'x' ? 'y' : 'x'
      const isSameDir = sourceDir[dirAccessor] === targetDir[dirAccessorOpposite]
      const sourceGtTargetOppo = sourceGapped[dirAccessorOpposite] > targetGapped[dirAccessorOpposite]
      const sourceLtTargetOppo = sourceGapped[dirAccessorOpposite] < targetGapped[dirAccessorOpposite]
      const flipSourceTarget =
        (sourceDir[dirAccessor] === 1 &&
          ((!isSameDir && sourceGtTargetOppo) || (isSameDir && sourceLtTargetOppo))) ||
        (sourceDir[dirAccessor] !== 1 &&
          ((!isSameDir && sourceLtTargetOppo) || (isSameDir && sourceGtTargetOppo)))

      if (flipSourceTarget) {
        points = dirAccessor === 'x' ? sourceTarget : targetSource
      }
    }

    const sourceGapPoint = { x: sourceGapped.x + sourceGapOffset.x, y: sourceGapped.y + sourceGapOffset.y }
    const targetGapPoint = { x: targetGapped.x + targetGapOffset.x, y: targetGapped.y + targetGapOffset.y }
    const maxXDistance = Math.max(
      Math.abs(sourceGapPoint.x - points[0].x),
      Math.abs(targetGapPoint.x - points[0].x)
    )
    const maxYDistance = Math.max(
      Math.abs(sourceGapPoint.y - points[0].y),
      Math.abs(targetGapPoint.y - points[0].y)
    )

    if (maxXDistance >= maxYDistance) {
      centerX = (sourceGapPoint.x + targetGapPoint.x) / 2
      centerY = points[0].y
    } else {
      centerX = points[0].x
      centerY = (sourceGapPoint.y + targetGapPoint.y) / 2
    }
  }

  const gappedSource = { x: sourceGapped.x + sourceGapOffset.x, y: sourceGapped.y + sourceGapOffset.y }
  const gappedTarget = { x: targetGapped.x + targetGapOffset.x, y: targetGapped.y + targetGapOffset.y }
  const pathPoints: XYPosition[] = []

  for (const point of [source, gappedSource, ...points, gappedTarget, target]) {
    const [a, b] = pathPoints.slice(-2)
    if (b && isBetween(a, b, point)) pathPoints.pop()
    pathPoints.push(point)
  }

  return [pathPoints, centerX, centerY, defaultOffsetX, defaultOffsetY]
}

function getBend(a: XYPosition, b: XYPosition, c: XYPosition, size: number) {
  const bendSize = Math.min(distance(a, b) / 2, distance(b, c) / 2, size)
  const { x, y } = b

  if ((a.x === x && x === c.x) || (a.y === y && y === c.y)) return `L${x} ${y}`

  if (a.y === y) {
    const xDir = a.x < c.x ? -1 : 1
    const yDir = a.y < c.y ? 1 : -1
    return `L ${x + bendSize * xDir},${y}Q ${x},${y} ${x},${y + bendSize * yDir}`
  }

  const xDir = a.x < c.x ? 1 : -1
  const yDir = a.y < c.y ? -1 : 1
  return `L ${x},${y + bendSize * yDir}Q ${x},${y} ${x + bendSize * xDir},${y}`
}

export function getSmoothStepPath({
  sourceX,
  sourceY,
  sourcePosition = 'bottom',
  targetX,
  targetY,
  targetPosition = 'top',
  borderRadius = 5,
  centerX,
  centerY,
  offset = 20,
  stepPosition = 0.5
}: GetSmoothStepPathParams): PathResult {
  const [points, labelX, labelY, offsetX, offsetY] = getPoints({
    source: { x: sourceX, y: sourceY },
    sourcePosition,
    target: { x: targetX, y: targetY },
    targetPosition,
    center: { x: centerX, y: centerY },
    offset,
    stepPosition
  })

  let path = `M${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length - 1; i++) {
    path += getBend(points[i - 1], points[i], points[i + 1], borderRadius)
  }
  path += `L${points[points.length - 1].x} ${points[points.length - 1].y}`

  return [path, labelX, labelY, offsetX, offsetY]
}

export function getStepPath(params: GetSmoothStepPathParams): PathResult {
  return getSmoothStepPath({ ...params, borderRadius: 0 })
}

export function getEdgePath(type: string | undefined, params: GetSmoothStepPathParams): PathResult {
  switch (type) {
    case 'straight':
      return getStraightPath(params)
    case 'step':
      return getStepPath(params)
    case 'smoothstep':
      return getSmoothStepPath(params)
    case 'simplebezier':
      return getSimpleBezierPath(params)
    case 'bezier':
    case 'default':
    default:
      return getBezierPath(params)
  }
}
