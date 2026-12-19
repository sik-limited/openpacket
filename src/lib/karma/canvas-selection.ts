import { isHidden, isLeaf, isTextBlock } from './canvas'

export const reserved = '[data-common-key],[data-template],[data-element-id]'

export function toggleMember(group: Element[], el: Element) {
  if (group.includes(el)) return group.filter((item) => item !== el)
  // A parent and its descendants must never be transformed twice.
  return [...group.filter((item) => !item.contains(el) && !el.contains(item)), el]
}

export function background(el: Element, body: HTMLElement) {
  if (isLeaf(el)) return false
  const r = el.getBoundingClientRect()
  if (
    r.width >= body.clientWidth * 0.95 &&
    r.height >= body.ownerDocument.documentElement.clientHeight * 0.95
  )
    return true
  return (
    !isTextBlock(el) &&
    !['absolute', 'fixed'].includes(el.ownerDocument.defaultView!.getComputedStyle(el).position)
  )
}

// Snapshot possible targets at pickup. During marquee movement no layout reads are needed.
export function marqueeTargets(body: HTMLElement, initial: Element[]) {
  const view = body.ownerDocument.defaultView!
  const selected = new Set(initial)
  const containers = new Set<Element>()
  for (const node of [...initial, ...body.querySelectorAll(reserved)]) {
    for (let parent = node.parentElement; parent && !containers.has(parent); parent = parent.parentElement)
      containers.add(parent)
  }
  const targets: { el: Element; rect: DOMRect; end: number; leaf: boolean; wrapper: boolean }[] = []
  function visit(el: Element) {
    if (isHidden(el) || el.matches(reserved + ',br,wbr,[hidden]') || selected.has(el)) return
    const style = view.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return
    const rect = el.getBoundingClientRect()
    const leaf = isLeaf(el) || isTextBlock(el)
    // Non-replaced inline runs belong to their text block and cannot be transformed.
    const eligible =
      rect.width && rect.height && (style.display !== 'inline' || isLeaf(el)) && !containers.has(el)
    const wrapper =
      !leaf &&
      ((rect.width >= body.clientWidth * 0.95 && rect.height >= view.innerHeight * 0.95) ||
        (style.position !== 'absolute' &&
          style.position !== 'fixed' &&
          style.backgroundColor === 'rgba(0, 0, 0, 0)' &&
          style.backgroundImage === 'none' &&
          style.borderStyle === 'none'))
    const entry = { el, rect, end: 0, leaf, wrapper }
    if (eligible) targets.push(entry)
    if (!leaf) for (const child of el.children) visit(child)
    entry.end = targets.length
  }
  for (const el of body.children) visit(el)
  const keep = initial.map((el) => ({ el, rect: el.getBoundingClientRect() }))
  return (area: DOMRect) => {
    const result = [...keep]
    for (let i = 0; i < targets.length;) {
      const { el, rect: r, end, leaf, wrapper } = targets[i++]
      const inside =
        r.left >= area.left && r.right <= area.right && r.top >= area.top && r.bottom <= area.bottom
      const intersects =
        r.right > area.left && r.left < area.right && r.bottom > area.top && r.top < area.bottom
      if (!wrapper && (inside || (leaf && intersects))) {
        result.push({ el, rect: r })
        i = end
      }
    }
    return result
  }
}
