export type MenuAnchor = { trigger: HTMLElement; x: number; y: number; keyboard: boolean }

// A single trigger can resolve many targets, e.g. the cards inside a canvas.
// Returning false preserves the browser menu over areas without custom actions.
export function contextTrigger(node: HTMLElement, show: (anchor: MenuAnchor) => boolean | void) {
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let timer: ReturnType<typeof setTimeout> | undefined
  let press: PointerEvent | undefined
  let openedAt = -Infinity
  function cancel() {
    clearTimeout(timer)
    press = undefined
  }
  function open(e: MouseEvent | KeyboardEvent) {
    const keyboard = e instanceof KeyboardEvent || (!e.clientX && !e.clientY && e.button === 0)
    const box = keyboard ? node.getBoundingClientRect() : undefined
    const x = box ? box.left + box.width / 2 : (e as MouseEvent).clientX
    const y = box ? box.top + box.height / 2 : (e as MouseEvent).clientY
    if (show({ trigger: node, x, y, keyboard }) === false) return
    e.preventDefault()
    e.stopPropagation()
    openedAt = performance.now()
  }
  node.addEventListener(
    'contextmenu',
    (e) => {
      cancel()
      if (performance.now() - openedAt < 400 && e.button !== 2) e.preventDefault()
      else if (!e.defaultPrevented) open(e)
    },
    options
  )
  node.addEventListener(
    'keydown',
    (e) => {
      if (!e.defaultPrevented && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) open(e)
    },
    options
  )
  node.addEventListener(
    'pointerdown',
    (e) => {
      cancel()
      openedAt = -Infinity
      if (e.pointerType === 'mouse' || !e.isPrimary || e.button !== 0) return
      press = e
      timer = setTimeout(() => {
        cancel()
        open(e)
      }, 550)
    },
    options
  )
  node.addEventListener(
    'pointermove',
    (e) => {
      if (press && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 5) cancel()
    },
    options
  )
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'dragstart'])
    node.addEventListener(event, cancel, options)
  node.addEventListener(
    'click',
    (e) => {
      if (e.detail && performance.now() - openedAt < 1000) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    },
    { ...options, capture: true }
  )
  return {
    update(next: typeof show) {
      show = next
    },
    destroy() {
      cancel()
      controller.abort()
    }
  }
}
