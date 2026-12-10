<script lang="ts">
  import { onDestroy, type Component } from 'svelte'
  import { measureNodeElement, hasSelector, isInteractive } from '../dom'
  import { calcAutoPan } from '../geometry'
  import { useFlow, setNodeIdContext } from '../hooks.svelte'
  import type { InternalNode, NodeProps } from '../types'
  import DefaultNode from './DefaultNode.svelte'

  let {
    node,
    nodeTypes = {}
  }: {
    node: InternalNode
    nodeTypes?: Record<string, Component<any>>
  } = $props()

  const store = useFlow()
  // svelte-ignore state_referenced_locally
  setNodeIdContext(node.id)

  const NodeComponent = $derived(nodeTypes[node.type ?? 'default'] ?? DefaultNode)
  const draggable = $derived(node.draggable ?? store.options.nodesDraggable ?? true)
  const selectable = $derived(node.selectable ?? store.options.elementsSelectable ?? true)
  const connectable = $derived(node.connectable ?? store.options.nodesConnectable ?? true)
  const focusable = $derived(store.options.nodesFocusable ?? true)
  const hasDimensions = $derived(node.measured.width !== undefined && node.measured.height !== undefined)
  const zIndex = $derived(node.internals.z)

  let element = $state<HTMLDivElement>()
  let dragging = $state(false)
  let suppressClick = false
  let start = { x: 0, y: 0 }
  let lastClient = { x: 0, y: 0 }
  let pointerId: number | null = null
  let autoPanFrame = 0
  let selectedAtDown = false

  const nodeProps = $derived<NodeProps>({
    id: node.id,
    data: node.data ?? {},
    type: node.type ?? 'default',
    width: node.width,
    height: node.height,
    parentId: node.parentId,
    sourcePosition: node.sourcePosition,
    targetPosition: node.targetPosition,
    selected: node.selected ?? false,
    dragging: node.dragging ?? false,
    selectable,
    deletable: node.deletable ?? true,
    draggable,
    isConnectable: connectable,
    positionAbsoluteX: node.internals.positionAbsolute.x,
    positionAbsoluteY: node.internals.positionAbsolute.y,
    zIndex
  })

  // Observe the DOM, not the InternalNode object that gets rebuilt by a measurement.
  $effect(() => {
    const el = element
    if (!el) return
    const id = el.dataset.flowNode!
    const measure = () => {
      if (!el.isConnected) return
      const { dimensions, handleBounds } = measureNodeElement(el, store.viewport.zoom, id)
      store.measureNode(id, dimensions, handleBounds)
    }
    const size = new ResizeObserver(measure)
    size.observe(el)
    const handles = new MutationObserver(measure)
    handles.observe(el, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-handlepos', 'data-handletype', 'data-handleid', 'data-connectable-end']
    })
    return () => {
      size.disconnect()
      handles.disconnect()
    }
  })

  let cleanup = () => {}
  onDestroy(() => cleanup())

  function stopAutoPan() {
    if (autoPanFrame) cancelAnimationFrame(autoPanFrame)
    autoPanFrame = 0
  }

  function startAutoPan() {
    if (autoPanFrame || store.options.autoPanOnNodeDrag === false) return
    const tick = () => {
      autoPanFrame = 0
      if (!dragging) return
      const container = element?.closest<HTMLElement>('[data-flow-root]')
      if (!container) return
      const rect = container.getBoundingClientRect()
      const [dx, dy] = calcAutoPan(
        { x: lastClient.x - rect.left, y: lastClient.y - rect.top },
        { width: rect.width, height: rect.height },
        store.options.autoPanSpeed ?? 15
      )
      if (dx || dy) {
        store.setViewport({
          ...store.viewport,
          x: store.viewport.x + dx,
          y: store.viewport.y + dy
        })
        store.dragNodes(toFlow(lastClient.x, lastClient.y), {
          snapGrid: store.options.snapGrid,
          nodeExtent: store.options.nodeExtent
        })
      }
      autoPanFrame = requestAnimationFrame(tick)
    }
    autoPanFrame = requestAnimationFrame(tick)
  }

  function toFlow(clientX: number, clientY: number) {
    const container = element?.closest<HTMLElement>('[data-flow-root]')
    if (!container) return { x: 0, y: 0 }
    const rect = container.getBoundingClientRect()
    const { x, y, zoom } = store.viewport
    return {
      x: (clientX - rect.left - x) / zoom,
      y: (clientY - rect.top - y) / zoom
    }
  }

  function onpointerdown(event: PointerEvent) {
    if (!element || event.button !== 0 || !event.isPrimary) return
    if (hasSelector(event.target, '[data-flow-handle]', element)) return
    if (
      pointerId !== null ||
      isInteractive(event.target) ||
      hasSelector(
        event.target,
        store.options.noDragClass ? '.' + CSS.escape(store.options.noDragClass) : '.nodrag',
        element
      )
    )
      return
    if (node.dragHandle && !hasSelector(event.target, `.${node.dragHandle}`, element)) return
    if (!draggable && !selectable) return

    event.stopPropagation()
    start = { x: event.clientX, y: event.clientY }
    lastClient = { x: event.clientX, y: event.clientY }
    pointerId = event.pointerId
    suppressClick = false
    selectedAtDown = !!node.selected

    if (selectable && !node.selected) {
      store.selectNode(node.id, event.metaKey || event.ctrlKey)
    }
    if (draggable)
      store.startDrag(node.id, toFlow(event.clientX, event.clientY), {
        additive: event.metaKey || event.ctrlKey,
        snapGrid: store.options.snapGrid,
        nodeExtent: store.options.nodeExtent
      })

    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      lastClient = { x: moveEvent.clientX, y: moveEvent.clientY }
      const distance = Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y)
      const threshold = store.options.nodeDragThreshold ?? 1
      if (!dragging && distance < threshold) return
      if (!draggable) return

      if (!dragging) {
        dragging = true
        store.dragging = true
        startAutoPan()
      }

      store.dragNodes(toFlow(moveEvent.clientX, moveEvent.clientY), {
        snapGrid: store.options.snapGrid,
        nodeExtent: store.options.nodeExtent
      })
      suppressClick = true
    }

    cleanup = () => {
      cleanup = () => {}
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', cancel)
      dragging = false
      store.dragging = false
      pointerId = null
      stopAutoPan()
      if (draggable) store.endDrag()
    }
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return
      cleanup()
      if (upEvent.type === 'pointerup' && suppressClick) {
        const suppress = (click: MouseEvent) => {
          click.preventDefault()
          click.stopPropagation()
          window.removeEventListener('click', suppress, true)
        }
        window.addEventListener('click', suppress, true)
        setTimeout(() => window.removeEventListener('click', suppress, true), 0)
        suppressClick = false
      }
    }

    const cancel = () => cleanup()
    window.addEventListener('blur', cancel)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  function onclick(event: MouseEvent) {
    if (suppressClick) {
      suppressClick = false
      event.stopPropagation()
      return
    }
    if (
      !selectable ||
      isInteractive(event.target) ||
      hasSelector(event.target, '[data-flow-handle]', element!)
    )
      return
    // Pointer-down already selected an unselected node for dragging. Only a
    // second click on an already-selected node should toggle it off.
    if (event.metaKey || event.ctrlKey) {
      if (selectedAtDown) store.selectNode(node.id, true)
      return
    }
    if (selectedAtDown) return
    store.selectNode(node.id)
  }

  function onkeydown(event: KeyboardEvent) {
    if (
      store.options.disableKeyboardA11y ||
      event.defaultPrevented ||
      event.isComposing ||
      event.target !== element
    )
      return
    const directions: Record<string, { x: number; y: number }> = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 }
    }
    const direction = directions[event.key]

    if (direction) {
      event.preventDefault()
      event.stopPropagation()
      const step = event.shiftKey ? 4 : 1
      store.moveSelectedNodes({ x: direction.x * step, y: direction.y * step })
      const position = store.getInternalNode(node.id)?.internals.positionAbsolute
      if (position) {
        store.announce(
          `${event.key.replace('Arrow', '').toLowerCase()} x ${Math.round(position.x)} y ${Math.round(position.y)}`
        )
      }
      return
    }

    if (event.key === 'Escape') {
      store.clearSelection()
    }
    if (selectable && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      store.selectNode(node.id, event.metaKey || event.ctrlKey)
    }
  }

  function onfocus() {
    if (!element?.matches(':focus-visible')) return
    const bounds = store.getViewportBounds()
    const x = node.internals.positionAbsolute.x
    const y = node.internals.positionAbsolute.y
    const width = node.measured.width ?? 0
    const height = node.measured.height ?? 0
    const inside =
      x + width >= bounds.x &&
      x <= bounds.x + bounds.width &&
      y + height >= bounds.y &&
      y <= bounds.y + bounds.height
    if (!inside) store.centerOnNode(node.id)
  }
</script>

{#if !node.hidden}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={element}
    data-flow-node={node.id}
    class={[
      'flow-node',
      node.class,
      { selected: node.selected, dragging, draggable, selectable, group: node.type === 'group' }
    ]}
    style:z-index={zIndex}
    style:transform={`translate(${node.internals.positionAbsolute.x}px, ${node.internals.positionAbsolute.y}px)`}
    style:visibility={hasDimensions ? 'visible' : 'hidden'}
    style:min-width={node.width !== undefined ? '0' : undefined}
    style:width={node.width !== undefined ? `${node.width}px` : undefined}
    style:height={node.height !== undefined ? `${node.height}px` : undefined}
    role={focusable ? 'group' : undefined}
    aria-roledescription="node"
    aria-label={node.ariaLabel}
    tabindex={focusable ? 0 : undefined}
    {onpointerdown}
    {onclick}
    onkeydown={focusable ? onkeydown : undefined}
    onfocus={focusable ? onfocus : undefined}
    {...node.domAttributes}
  >
    <NodeComponent {...nodeProps} />
  </div>
{/if}

<style>
  .flow-node {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    min-width: 150px;
    padding: 10px 14px;
    border: 1px solid #e6e6ea;
    border-radius: 8px;
    background: #fff;
    color: #202127;
    font-size: 12px;
    text-align: center;
    box-shadow:
      0 3.54px 4.55px #00000005,
      0 3.54px 4.55px #0000000d,
      0 0.51px 1.01px #0000001a;
    user-select: none;
    touch-action: none;
  }
  .flow-node.selectable {
    cursor: grab;
  }
  .flow-node.dragging {
    cursor: grabbing;
    z-index: 1000 !important;
  }
  .flow-node.selectable:hover {
    border-color: #c5c5c5;
  }
  .flow-node.selected {
    border-color: #6657fe;
    box-shadow:
      0 0 0 3px #4435f41f,
      0 3.54px 4.55px #00000005;
  }
  .flow-node.group {
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    box-shadow: none;
  }
  .flow-node:focus-visible {
    outline: none;
    border-color: #6657fe;
    box-shadow: 0 0 0 4px #4435f41f;
  }
</style>
