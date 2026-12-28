type Box = { x: number; y: number; width: number; height: number }
type Point = [number, number]

// Use screen coordinates so arrowheads and clearance stay legible at overview zoom.
export function submissionPath(a: Box, b: Box, boxes: Box[]): Point[] {
  const sx = a.x + a.width
  const sy = a.y + a.height / 2 + Math.min(6, a.height / 5)
  const ey = b.y + b.height / 2 - Math.min(6, b.height / 5)
  const end = b.x + b.width
  if (b.x > sx) {
    const mid = sx + (b.x - sx) * 0.5
    return [[sx, sy], [mid, sy], [mid, ey], [b.x, ey]]
  }
  // Fixed-height labels on adjacent rows can overlap at overview zoom.
  const centerDelta = b.y + b.height / 2 - (a.y + a.height / 2)
  if (Math.abs(centerDelta) < Math.min(a.height, b.height) / 2) {
    const top = Math.min(a.y, b.y) - 14
    return [[sx, sy], [sx + 14, sy], [sx + 14, top], [b.x - 14, top], [b.x - 14, ey], [b.x, ey]]
  }
  const down = centerDelta > 0
  let outer = sx
  let clear = down ? a.y + a.height : a.y
  const turn = end - Math.min(24, b.width / 2)
  for (const box of boxes) {
    if (box === a || box === b || box.x > Math.max(sx, end)) continue
    if (box.y < Math.max(sy, ey) && box.y + box.height > Math.min(sy, ey)) {
      outer = Math.max(outer, box.x + box.width)
      if (box.x + box.width >= turn)
        clear = down ? Math.max(clear, box.y + box.height) : Math.min(clear, box.y)
    }
  }
  // A longer row exposes a top/bottom edge beyond all intervening rows.
  if (end - outer > 36) {
    const turn = (outer + end) / 2
    return [[sx, sy], [turn, sy], [turn, down ? b.y : b.y + b.height]]
  }
  // Keep the outgoing and returning legs distinct on stacked rows.
  const lane = Math.max(end, outer) + (down && outer > sx ? 20 : 11)
  // Return through the gap above/below a neighbouring column instead of
  // drawing through it to reach the shorter destination row.
  let near = down ? b.y : b.y + b.height
  for (const box of boxes) {
    if (box.x < end || box.x >= lane || box.y > ey || box.y + box.height < ey) continue
    near = down ? Math.min(near, box.y) : Math.max(near, box.y + box.height)
  }
  if (near !== (down ? b.y : b.y + b.height) && (down ? near > clear : near < clear)) {
    const gap = clear + (near - clear) * 0.75
    return [[sx, sy], [lane, sy], [lane, gap], [turn, gap], [turn, down ? b.y : b.y + b.height]]
  }
  return [[sx, sy], [lane, sy], [lane, ey], [end, ey]]
}

export function drawSubmissionPath(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1]
    const [x, y] = points[i]
    const [nx, ny] = points[i + 1]
    const r = Math.min(9, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2)
    ctx.arcTo(x, y, nx, ny, r)
  }
  const [x, y] = points.at(-1)!
  const [px, py] = points.at(-2)!
  ctx.lineTo(x, y)
  // A narrow knockout distinguishes crossings from junctions.
  ctx.lineWidth = 4
  ctx.strokeStyle = '#f7f7f9'
  ctx.stroke()
  ctx.lineWidth = 1.7
  ctx.strokeStyle = '#13945a'
  ctx.stroke()
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(Math.atan2(y - py, x - px))
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(-6, -3.5)
  ctx.lineTo(-6, 3.5)
  ctx.fillStyle = '#08784c'
  ctx.fill()
  ctx.restore()
}
