/** Karma page-builder canvas. Coordinates are always in the iframe's unscaled viewport.
 * The parent owns the controls, so they never participate in hit testing or saved HTML.
 */
export type DropTarget = { ref: Element; where: 'before' | 'after' | 'inside' }

const INLINE_TAGS = new Set([
  'strong',
  'em',
  'b',
  'i',
  'u',
  's',
  'span',
  'mark',
  'code',
  'small',
  'sub',
  'sup',
  'br',
  'wbr',
  'abbr',
  'cite',
  'q',
  'time',
  'kbd',
  'var'
])
const HIDDEN_TAGS = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript', 'title', 'base'])
const LEAF_TAGS = new Set([
  'img',
  'video',
  'audio',
  'iframe',
  'svg',
  'canvas',
  'picture',
  'input',
  'textarea',
  'select',
  'button',
  'hr',
  'br',
  'embed',
  'object'
])
export const tagOf = (el: Element) => el.tagName.toLowerCase()
export const isHidden = (el: Element) => HIDDEN_TAGS.has(tagOf(el))
export const isLeaf = (el: Element) => LEAF_TAGS.has(tagOf(el))

/** The element a click should select: SVG internals resolve to the <svg>, inline formatting to its block. */
export function selectableFrom(target: EventTarget | null, body: HTMLElement, exact = false): Element | null {
  // Canvas nodes belong to the iframe's realm, so `instanceof Element` from here is always false.
  const node = target as Node | null
  let el =
    !node || typeof node.nodeType !== 'number'
      ? null
      : node.nodeType === 1
        ? (node as Element)
        : node.parentElement
  if (!el || !body.contains(el) || el === body) return null
  const svg = el.closest('svg')
  if (svg) el = svg
  // `exact` (Alt+click) keeps inline elements such as <mark> or <strong> as the selection.
  while (
    !exact &&
    el.parentElement &&
    el.parentElement !== body &&
    !el.hasAttribute('aria-placeholder') &&
    INLINE_TAGS.has(tagOf(el)) &&
    el.ownerDocument.defaultView?.getComputedStyle(el).display === 'inline'
  )
    el = el.parentElement
  return isHidden(el) ? null : el
}

/** True when an element holds text that can be edited in place. */
export function isTextBlock(el: Element): boolean {
  if (isLeaf(el) || isHidden(el) || el.closest('svg')) return false
  if (!el.childElementCount) return true
  // Text written directly in a flex or grid container can only be edited through it.
  const ownText = Array.prototype.some.call(
    el.childNodes,
    (node: Node) => node.nodeType === 3 && !!node.textContent?.trim()
  )
  // Reject layout containers before reading a potentially large subtree on drag.
  for (const child of el.children) {
    const tag = tagOf(child)
    if (tag !== 'a' && !INLINE_TAGS.has(tag)) return false
    // A line break has no box of its own, even where a flex container makes it a block.
    if (tag === 'br' || tag === 'wbr') continue
    // Positioned spans and flex/grid children have their own transformable boxes,
    // unless the container's own text runs between them, as in "Name | Role".
    if (!ownText && child.ownerDocument.defaultView?.getComputedStyle(child).display === 'block') return false
  }
  // Never serialize embedded media or resolved asset bytes as editable text.
  return (
    !!el.textContent?.trim() &&
    !el.querySelector('img,video,audio,svg,iframe,object,script,style,[style*="data:"],[style*="blob:"]')
  )
}

/** Nearest ancestor (or self) that is a text block. */
export function textBlockFrom(el: Element, body: HTMLElement): Element | null {
  for (let current: Element | null = el; current && current !== body; current = current.parentElement)
    if (isTextBlock(current)) return current
  return null
}

export function labelOf(el: Element): string {
  const id = el.id ? `#${el.id}` : ''
  const cls =
    typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : ''
  return `${tagOf(el)}${id || cls}`
}

function laysOutHorizontally(parent: Element, children: Element[]): boolean {
  const view = parent.ownerDocument.defaultView
  if (!view) return false
  const style = view.getComputedStyle(parent)
  if (style.display.includes('flex')) return !style.flexDirection.startsWith('column')
  if (style.display.includes('grid')) return style.gridTemplateColumns.trim().split(/\s+/).length > 1
  return children.some((child) => view.getComputedStyle(child).display.startsWith('inline'))
}

/** Where a dragged element would land for a pointer position inside the canvas viewport. */
export function findDropTarget(
  doc: Document,
  x: number,
  y: number,
  dragged: Element | null
): DropTarget | null {
  const body = doc.body
  const ref = selectableFrom(doc.elementFromPoint(x, y), body)
  if (!ref)
    return body.lastElementChild && body.lastElementChild !== dragged
      ? { ref: body.lastElementChild, where: 'after' }
      : null
  if (dragged && (ref === dragged || dragged.contains(ref))) return null
  const rect = ref.getBoundingClientRect()
  const horizontal = ref.parentElement ? laysOutHorizontally(ref.parentElement, [ref]) : false
  const ratio = horizontal
    ? (x - rect.left) / Math.max(rect.width, 1)
    : (y - rect.top) / Math.max(rect.height, 1)
  const container = !isLeaf(ref) && !isTextBlock(ref)
  if (container && ratio > 0.25 && ratio < 0.75) {
    // Inside a container, aim between its children rather than always appending.
    const children = Array.from(ref.children).filter((child) => !isHidden(child) && child !== dragged)
    if (!children.length) return { ref, where: 'inside' }
    const inner = laysOutHorizontally(ref, children)
    for (const child of children) {
      const box = child.getBoundingClientRect()
      if (inner ? x < box.left + box.width / 2 : y < box.top + box.height / 2)
        return { ref: child, where: 'before' }
    }
    return { ref: children[children.length - 1], where: 'after' }
  }
  return { ref, where: ratio < 0.5 ? 'before' : 'after' }
}

/** Indicator geometry for a drop target, in canvas viewport coordinates. */
export function dropIndicator(target: DropTarget): {
  left: number
  top: number
  width: number
  height: number
  line: boolean
} {
  const rect = target.ref.getBoundingClientRect()
  if (target.where === 'inside')
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, line: false }
  const horizontal = target.ref.parentElement
    ? laysOutHorizontally(target.ref.parentElement, [target.ref])
    : false
  if (horizontal)
    return {
      left: (target.where === 'before' ? rect.left : rect.right) - 1,
      top: rect.top,
      width: 2,
      height: rect.height,
      line: true
    }
  return {
    left: rect.left,
    top: (target.where === 'before' ? rect.top : rect.bottom) - 1,
    width: rect.width,
    height: 2,
    line: true
  }
}

export function applyDrop(node: Node, target: DropTarget) {
  if (target.where === 'inside') target.ref.appendChild(node)
  else if (target.where === 'before') target.ref.before(node)
  else target.ref.after(node)
}

const cssEscape = (value: string) =>
  typeof CSS !== 'undefined' && CSS.escape
    ? CSS.escape(value)
    : value.replace(/[^\w-]/g, (character) => `\\${character}`)
const uniqueId = (el: Element, body: HTMLElement) =>
  /^[a-z_][\w-]*$/i.test(el.id) && body.querySelectorAll(`#${cssEscape(el.id)}`).length === 1
    ? `#${cssEscape(el.id)}`
    : ''
const nthOfType = (el: Element) => {
  let index = 1
  for (let sibling = el.previousElementSibling; sibling; sibling = sibling.previousElementSibling)
    if (sibling.localName === el.localName && sibling.namespaceURI === el.namespaceURI) index += 1
  return `${cssEscape(el.localName)}:nth-of-type(${index})`
}

/** A selector that matches exactly this element inside the canvas body: `#id` when unique, else an `nth-of-type` path. */
export function selectorOf(el: Element, body: HTMLElement): string {
  const steps: string[] = []
  for (let current: Element | null = el; current && current !== body; current = current.parentElement) {
    const id = uniqueId(current, body)
    if (id) return [id, ...steps].join(' > ')
    steps.unshift(nthOfType(current))
  }
  return ['body', ...steps].join(' > ')
}

/** Karma layer tree, built only while the layer picker is open. */
export function buildTree(body: HTMLElement) {
  const nodes: { el: Element; label: string; text: string; depth: number }[] = []
  function visit(parent: Element, depth: number) {
    for (const el of parent.children) {
      if (isHidden(el) || el.matches('br,wbr')) continue
      const leaf = isLeaf(el)
      const text =
        leaf || isTextBlock(el)
          ? (el.getAttribute('alt') || el.textContent || el.getAttribute('aria-placeholder') || '')
              .replace(/\s+/g, ' ')
              .trim()
          : ''
      nodes.push({ el, label: labelOf(el), text, depth })
      if (!leaf && depth < 32) visit(el, depth + 1)
    }
  }
  visit(body, 0)
  return nodes
}
