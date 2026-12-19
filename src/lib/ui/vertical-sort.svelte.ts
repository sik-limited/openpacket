import {
  draggable,
  dropTargetForElements,
  type ElementDragPayload
} from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter'
import { combine } from '@atlaskit/pragmatic-drag-and-drop/utils/combine'
import { preserveOffsetOnSource } from '@atlaskit/pragmatic-drag-and-drop/utils/preserve-offset-on-source'
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/utils/set-custom-native-drag-preview'
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element'

export type SortTarget = { id: string; gap: number; to: number; zone?: string; outside: boolean }
export type SortPlan = {
  gap?: number
  removing?: boolean
  blocked?: string
  preview?: () => void
  drop?: (release: { x: number; y: number }) => void
}
type Options = {
  ids: () => readonly string[]
  disabled: () => boolean
  revision: () => number
  resolve: (target: SortTarget) => SortPlan | undefined
  clearPreview: () => void
}

// The rail stays fixed while the consumer previews the new order elsewhere.
// Resolve once per insertion point, not on every dragover or scroll event.
export function createVerticalSort(options: Options) {
  const scope = Symbol()
  const items = new Map<string, HTMLElement>()
  let dragging = $state<string>()
  let active = $state.raw<SortPlan>()
  let cached: { target: SortTarget; plan?: SortPlan } | undefined
  function resolve(target: SortTarget) {
    const prev = cached?.target
    if (
      prev &&
      prev.id === target.id &&
      prev.gap === target.gap &&
      prev.zone === target.zone &&
      prev.outside === target.outside
    )
      return cached?.plan
    const plan = options.resolve(target)
    cached = { target, plan }
    return plan
  }
  function indicate(plan?: SortPlan) {
    if (active === plan) return
    active = plan
    if (plan?.preview) plan.preview()
    else options.clearPreview()
  }
  function clearTarget() {
    cached = undefined
    indicate()
  }

  function accepts({ source }: { source: ElementDragPayload }) {
    return source.data.scope === scope && source.data.revision === options.revision() && !options.disabled()
  }

  // The insertion gap is relative to the original list. Only measure O(log n) rows per drag.
  function insertion(element: HTMLElement, id: string, clientX: number, clientY: number) {
    // Offset geometry does not move with the visual gap. Measuring transformed
    // rectangles here would make the target oscillate under a stationary cursor.
    const y = clientY - element.getBoundingClientRect().top + element.scrollTop
    const ids = options.ids()
    const from = ids.indexOf(id)
    if (from < 0) return
    let low = 0,
      high = ids.length
    while (low < high) {
      const mid = (low + high) >>> 1
      const row = items.get(ids[mid])
      if (!row) return
      // A settling wrapper temporarily becomes the offset parent during FLIP.
      let top = row.offsetTop
      for (
        let parent = row.offsetParent;
        parent instanceof HTMLElement && parent !== element;
        parent = parent.offsetParent
      )
        top += parent.offsetTop
      if (y < top + row.offsetHeight / 2) high = mid
      else low = mid + 1
    }
    const to = low > from ? low - 1 : low
    const over = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-sort-zone]')
    const zone = over && element.contains(over) ? over.dataset.sortZone : undefined
    return resolve({ id, gap: low, to, zone, outside: false })
  }

  function target(element: HTMLElement, outside: boolean) {
    return dropTargetForElements({
      element,
      canDrop: accepts,
      getData: ({ source, input }) => {
        const id = String(source.data.id)
        return {
          plan: outside
            ? resolve({ id, outside: true, gap: -1, to: -1 })
            : insertion(element, id, input.clientX, input.clientY)
        }
      },
      onDragEnter: ({ self }) => indicate(self.data.plan as SortPlan | undefined),
      onDrag: ({ self }) => indicate(self.data.plan as SortPlan | undefined),
      onDragLeave: () => indicate(),
      onDrop: ({ source, self, location }) => {
        if (!accepts({ source })) return
        const plan = self.data.plan as SortPlan | undefined
        const { clientX, clientY } = location.current.input
        plan?.drop?.({
          x: clientX - Number(source.data.dx),
          y: clientY - Number(source.data.dy)
        })
      }
    })
  }

  function container(element: HTMLElement) {
    return {
      destroy: combine(
        autoScrollForElements({ element, canScroll: accepts, getAllowedAxis: () => 'vertical' }),
        target(element, false),
        clearTarget
      )
    }
  }
  function removeTarget(element: HTMLElement) {
    return { destroy: target(element, true) }
  }

  function item(element: HTMLElement, id: string) {
    items.set(id, element)
    const cleanup = draggable({
      element,
      canDrag: () => !options.disabled() && options.ids().length > 1,
      getInitialData: ({ input }) => {
        const rect = element.getBoundingClientRect()
        return {
          scope,
          id,
          revision: options.revision(),
          dx: input.clientX - rect.left,
          dy: input.clientY - rect.top
        }
      },
      onGenerateDragPreview: ({ nativeSetDragImage, location }) => {
        setCustomNativeDragPreview({
          nativeSetDragImage,
          getOffset: preserveOffsetOnSource({ element, input: location.initial.input }),
          render: ({ container }) => {
            const clone = element.cloneNode(true) as HTMLElement
            clone.dataset.sortPreview = ''
            clone.removeAttribute('id')
            clone.setAttribute('aria-hidden', 'true')
            clone.querySelectorAll('[id]').forEach((child) => child.removeAttribute('id'))
            clone.querySelectorAll('img').forEach((image) => image.removeAttribute('loading'))
            clone.style.boxShadow = 'none'
            clone.style.width = element.getBoundingClientRect().width + 'px'
            container.append(clone)
          }
        })
      },
      onDragStart: () => {
        dragging = id
      },
      onDrop: () => {
        dragging = undefined
        clearTarget()
      }
    })
    return {
      destroy() {
        cleanup()
        if (items.get(id) === element) items.delete(id)
        if (dragging === id) {
          dragging = undefined
          clearTarget()
        }
      }
    }
  }
  return {
    container,
    item,
    removeTarget,
    get blocked() {
      return active?.blocked
    },
    get removing() {
      return active?.removing
    },
    get dragging() {
      return dragging
    },
    get gap() {
      return active?.gap
    }
  }
}
