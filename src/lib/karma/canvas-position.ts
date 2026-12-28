import { selectorOf } from './canvas'
import type { CanvasOperation } from './canvas-operations'

export type Guides = { x?: number; y?: number }
type Point = { x: number; y: number }

export function isPositioned(el: Element) {
  const position = el.ownerDocument.defaultView?.getComputedStyle(el).position
  return position === 'absolute' || position === 'fixed'
}

function axis(start: number, size: number) {
  return [start, start + size / 2, start + size]
}

function snap(delta: number, stops: number[], lines: number[], threshold: number) {
  let offset = 0
  let guide: number | undefined
  for (const stop of stops) {
    for (const line of lines) {
      const d = line - stop - delta
      if (Math.abs(d) >= threshold) continue
      offset = d
      threshold = Math.abs(d)
      guide = line
    }
  }
  return { value: delta + offset, guide }
}

// Translate is applied before the element's own rotate/scale/transform. Resolve
// the pointer delta through the ancestor transforms, retaining the authored units.
function parentAxes(el: Element) {
  const view = el.ownerDocument.defaultView!
  let matrix = new DOMMatrix()
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent)
    const local = new DOMMatrix()
    if (style.rotate !== 'none') local.rotateSelf(parseFloat(style.rotate) || 0)
    if (style.scale !== 'none') {
      const [sx, sy = sx] = style.scale.split(' ').map(Number)
      local.scaleSelf(sx, sy)
    }
    if (style.transform !== 'none') local.multiplySelf(new DOMMatrix(style.transform))
    matrix = local.multiply(matrix)
  }
  const inverse = matrix.inverse()
  return Number.isFinite(inverse.a) ? inverse : new DOMMatrix()
}

function increment(value: string | undefined, delta: number) {
  const amount = Math.round(delta * 100) / 100
  if (!amount) return value ?? '0px'
  if (!value || /^-?[\d.]+px$/.test(value))
    return Math.round((parseFloat(value ?? '0') + amount) * 100) / 100 + 'px'
  return `calc(${value} ${amount < 0 ? '-' : '+'} ${Math.abs(amount)}px)`
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'horizontal' | 'vertical'
export type Corner = 'nw' | 'ne' | 'sw' | 'se'

export function union(rects: DOMRect[]) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const r of rects) {
    left = Math.min(left, r.left)
    top = Math.min(top, r.top)
    right = Math.max(right, r.right)
    bottom = Math.max(bottom, r.bottom)
  }
  return new DOMRect(left, top, right - left, bottom - top)
}

function measure(elements: Element[]) {
  const axes = new Map<Element | null, DOMMatrix>()
  return elements.map((el) => {
    const parent = el.parentElement
    if (!axes.has(parent)) axes.set(parent, parentAxes(el))
    const matrix = axes.get(parent)!
    const computed = el.ownerDocument.defaultView!.getComputedStyle(el)
    const base = computed.translate
    const [tx, ty, tz] = base === 'none' ? [] : (base.match(/calc\([^)]*\)|\S+/g) ?? [])
    const [sx, sy = sx, sz] = computed.scale === 'none' ? [1] : computed.scale.split(' ').map(Number)
    const style = (el as HTMLElement | SVGElement).style
    const original = el.getAttribute('style')
    const rect = el.getBoundingClientRect()
    const pivot = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    function scaleBy(factor: number) {
      const round = (n: number) => Math.round(n * factor * 100000) / 100000
      return [round(sx), round(sy), sz].filter((n) => n !== undefined).join(' ')
    }
    function changes(dx: number, dy: number, factor = 1, preview = false) {
      const translate = [
        increment(tx, matrix.a * dx + matrix.c * dy),
        increment(ty, matrix.b * dx + matrix.d * dy),
        tz
      ]
        .filter(Boolean)
        .join(' ')
      const props: Record<string, string> = {}
      if (preview || dx || dy) props.translate = translate
      if (factor !== 1) props.scale = scaleBy(factor)
      return props
    }
    function restore() {
      if (original === null) el.removeAttribute('style')
      else el.setAttribute('style', original)
    }
    return { el, rect, pivot, style, restore, scaleBy, changes }
  })
}

type Member = ReturnType<typeof measure>[number]
function operation(member: Member, props: Record<string, string>): CanvasOperation[] {
  if (!Object.keys(props).length) return []
  const { el } = member
  return [
    {
      op: 'set_style',
      selector: selectorOf(el, el.ownerDocument.body),
      style: Object.fromEntries(Object.entries(props).map(([key, value]) => [key, value + ' !important']))
    }
  ]
}

export function alignSelection(elements: Element[], mode: Alignment) {
  const members = measure(elements)
  const bounds = union(members.map((m) => m.rect))
  if (mode === 'horizontal' || mode === 'vertical') {
    if (members.length < 3) return []
    const horizontal = mode === 'horizontal'
    const start = horizontal ? 'left' : 'top'
    const size = horizontal ? 'width' : 'height'
    members.sort((a, b) => a.rect[start] - b.rect[start])
    const gap = (bounds[size] - members.reduce((sum, m) => sum + m.rect[size], 0)) / (members.length - 1)
    let cursor = bounds[start]
    return members.flatMap((m) => {
      const d = cursor - m.rect[start]
      cursor += m.rect[size] + gap
      return operation(m, m.changes(horizontal ? d : 0, horizontal ? 0 : d))
    })
  }
  return members.flatMap((m) => {
    const r = m.rect
    const dx =
      mode === 'left'
        ? bounds.left - r.left
        : mode === 'center'
          ? bounds.left + bounds.width / 2 - m.pivot.x
          : mode === 'right'
            ? bounds.right - r.right
            : 0
    const dy =
      mode === 'top'
        ? bounds.top - r.top
        : mode === 'middle'
          ? bounds.top + bounds.height / 2 - m.pivot.y
          : mode === 'bottom'
            ? bounds.bottom - r.bottom
            : 0
    return operation(m, m.changes(dx, dy))
  })
}

/** Snapshot geometry once. All drag previews use viewport deltas, including inside transformed parents. */
export function positionDrag(elements: Element[], withGuides: boolean, corner?: Corner) {
  const doc = elements[0].ownerDocument
  const members = measure(elements)
  const bounds = union(members.map((m) => m.rect))
  const width = doc.documentElement.clientWidth
  const height = doc.documentElement.clientHeight
  const xLines = axis(0, width),
    yLines = axis(0, height)
  const xStops = axis(bounds.left, bounds.width),
    yStops = axis(bounds.top, bounds.height)
  if (withGuides) {
    const selected = new Set(elements)
    for (const parent of new Set(elements.map((el) => el.parentElement))) {
      if (!parent) continue
      for (const sibling of parent.children) {
        if (selected.has(sibling)) continue
        const box = sibling.getBoundingClientRect()
        if (!box.width || !box.height) continue
        xLines.push(...axis(box.left, box.width))
        yLines.push(...axis(box.top, box.height))
      }
    }
  }
  const vx = corner?.endsWith('w') ? -bounds.width : bounds.width
  const vy = corner?.startsWith('n') ? -bounds.height : bounds.height
  const anchor = { x: vx < 0 ? bounds.right : bounds.left, y: vy < 0 ? bounds.bottom : bounds.top }
  if (corner) {
    // One batched probe gives the true viewport pivot even for off-centre origins,
    // rotated elements and percentage transforms. A half-scale moves halfway to it.
    for (const m of members) {
      m.style.setProperty('scale', m.scaleBy(0.5), 'important')
    }
    for (const m of members) {
      const r = m.el.getBoundingClientRect()
      m.pivot.x = r.left + r.right - m.pivot.x
      m.pivot.y = r.top + r.bottom - m.pivot.y
    }
  }

  function update(delta: Point, threshold = 0, lock = false) {
    const guides: Guides = {}
    if (corner) {
      const factor = Math.max(0.05, 1 + (delta.x * vx + delta.y * vy) / Math.max(1, vx * vx + vy * vy))
      return { dx: 0, dy: 0, factor, guides }
    }
    const vertical = Math.abs(delta.y) > Math.abs(delta.x)
    const x = lock && vertical ? { value: 0, guide: undefined } : snap(delta.x, xStops, xLines, threshold)
    const y = lock && !vertical ? { value: 0, guide: undefined } : snap(delta.y, yStops, yLines, threshold)
    const dx = Math.max(
      Math.min(bounds.width, 16) - bounds.right,
      Math.min(width - bounds.left - Math.min(bounds.width, 16), x.value)
    )
    const dy = Math.max(
      Math.min(bounds.height, 16) - bounds.bottom,
      Math.min(height - bounds.top - Math.min(bounds.height, 16), y.value)
    )
    if (dx === x.value) guides.x = x.guide
    if (dy === y.value) guides.y = y.guide
    return { dx, dy, factor: 1, guides }
  }
  function properties(m: Member, { dx, dy, factor }: ReturnType<typeof update>, preview = false) {
    return m.changes(
      dx + (m.pivot.x - anchor.x) * (factor - 1),
      dy + (m.pivot.y - anchor.y) * (factor - 1),
      factor,
      preview
    )
  }
  return {
    preview(delta: Point, threshold: number, lock: boolean) {
      const result = update(delta, threshold, lock)
      const { dx, dy, factor, guides } = result
      const transform = (r: DOMRect) =>
        new DOMRect(
          anchor.x + (r.left - anchor.x) * factor + dx,
          anchor.y + (r.top - anchor.y) * factor + dy,
          r.width * factor,
          r.height * factor
        )
      for (const m of members) {
        const props = properties(m, result, true)
        // Always use the pickup values when a handle returns to its starting axis.
        m.style.setProperty('translate', props.translate, 'important')
        if (corner) m.style.setProperty('scale', props.scale ?? m.scaleBy(1), 'important')
      }
      return { guides, rect: transform(bounds), rects: members.map((m) => transform(m.rect)) }
    },
    cancel() {
      for (const m of members) m.restore()
      return { rect: bounds, rects: members.map((m) => m.rect) }
    },
    operations(delta: Point, threshold = 0, lock = false) {
      const result = update(delta, threshold, lock)
      return members.flatMap((m) => operation(m, properties(m, result)))
    }
  }
}

// Reordering explicitly placed grid children alone has no visual effect.
export function gridSwap(el: Element, ref: Element): CanvasOperation[] {
  const parent = el.parentElement
  const doc = el.ownerDocument
  const view = doc.defaultView!
  if (!parent || ref.parentElement !== parent || !view.getComputedStyle(parent).display.includes('grid'))
    return []
  function area(node: Element) {
    const s = view.getComputedStyle(node)
    if (s.gridRowStart === 'auto' || s.gridColumnStart === 'auto') return
    return [s.gridRowStart, s.gridColumnStart, s.gridRowEnd, s.gridColumnEnd].join(' / ')
  }
  const first = area(el),
    second = area(ref)
  if (!first || !second || first === second) return []
  const setArea = (node: Element, value: string): CanvasOperation => ({
    op: 'set_style',
    selector: selectorOf(node, doc.body),
    style: { 'grid-area': value + ' !important' }
  })
  return [setArea(el, second), setArea(ref, first)]
}
