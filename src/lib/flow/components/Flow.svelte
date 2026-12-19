<script lang="ts">
  import { untrack, type Component, type Snippet } from 'svelte'
  import { createFlowStore, type FlowStore } from '../flow.svelte'
  import { setFlowContext } from '../hooks.svelte'
  import { isInteractive } from '../dom'
  import { getSelectionRect, pointToRendererPoint, rendererPointToPoint } from '../geometry'
  import { calcAutoPan } from '../geometry'
  import { isMacOs } from '../geometry'
  import type { EdgeLayouted, FlowEdge, FlowNode, FlowOptions, SelectionMode } from '../types'
  import { zoomFromWheel } from '../viewport'
  import ConnectionLine from './ConnectionLine.svelte'
  import EdgeLabels from './EdgeLabels.svelte'
  import EdgeLayer from './EdgeLayer.svelte'
  import NodeWrapper from './NodeWrapper.svelte'
  import DefaultNode from './DefaultNode.svelte'
  import GroupNode from './GroupNode.svelte'

  let {
    store = createFlowStore(),
    nodeTypes = {},
    edgeTypes = {},
    options = {},
    fitView = false,
    selectionOnDrag = false,
    selectionMode,
    edgeLabel,
    children
  }: {
    store?: FlowStore
    nodeTypes?: Record<string, Component<any>>
    edgeTypes?: Record<string, Component<any>>
    options?: FlowOptions
    fitView?: boolean
    selectionOnDrag?: boolean
    selectionMode?: SelectionMode
    edgeLabel?: Snippet<[EdgeLayouted]>
    children?: Snippet
  } = $props()

  // svelte-ignore state_referenced_locally
  const resolvedNodeTypes = $derived({ default: DefaultNode, group: GroupNode, ...nodeTypes })

  // svelte-ignore state_referenced_locally
  setFlowContext(store)

  let root = $state<HTMLDivElement>()
  let width = $state(0)
  let height = $state(0)
  let fitted = false
  let spacePressed = $state(false)

  $effect(() => {
    store.setSize(width, height)
  })

  $effect(() => {
    const next = { ...options }
    untrack(() => store.setOptions(next))
  })

  $effect(() => {
    if (fitView && store.nodesInitialized && width && height && !fitted) {
      fitted = true
      store.fitView()
    }
  })

  type Interaction =
    | { type: 'pan'; startX: number; startY: number; viewport: { x: number; y: number }; moved: boolean }
    | {
        type: 'marquee'
        startX: number
        startY: number
        startFlow: { x: number; y: number }
        moved: boolean
      }

  let interaction: Interaction | null = null
  let activePointer: number | null = null

  function flowPoint(clientX: number, clientY: number) {
    if (!root) return { x: 0, y: 0 }
    const rect = root.getBoundingClientRect()
    return pointToRendererPoint({ x: clientX - rect.left, y: clientY - rect.top }, [
      store.viewport.x,
      store.viewport.y,
      store.viewport.zoom
    ])
  }

  function isChrome(target: EventTarget | null) {
    return (
      target instanceof Element &&
      !!target.closest(
        '[data-flow-node], .flow-handle, .flow-panel, .flow-controls, .flow-minimap, .flow-node-toolbar, .flow-edge-toolbar, .flow-edge-label, .flow-edge-interaction'
      )
    )
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || isChrome(event.target)) return
    if (!root || interaction || isInteractive(event.target)) return
    if (
      event.target instanceof Element &&
      (event.target.closest('[data-flow-root]') !== root ||
        (store.options.noPanClass && event.target.closest('.' + CSS.escape(store.options.noPanClass))))
    )
      return
    root.focus({ preventScroll: true })
    activePointer = event.pointerId
    const rect = root.getBoundingClientRect()
    const startX = event.clientX - rect.left
    const startY = event.clientY - rect.top
    const marquee = selectionOnDrag && !spacePressed ? true : event.shiftKey || event.metaKey

    if (marquee) {
      const startFlow = pointToRendererPoint({ x: startX, y: startY }, [
        store.viewport.x,
        store.viewport.y,
        store.viewport.zoom
      ])
      interaction = { type: 'marquee', startX, startY, startFlow, moved: false }
      store.setSelectionRect({ x: startX, y: startY, width: 0, height: 0 })
    } else {
      interaction = {
        type: 'pan',
        startX: event.clientX,
        startY: event.clientY,
        viewport: { x: store.viewport.x, y: store.viewport.y },
        moved: false
      }
    }

    root.setPointerCapture(event.pointerId)
    root.style.cursor = marquee ? 'crosshair' : 'grabbing'
  }

  function onpointermove(event: PointerEvent) {
    if (!interaction || !root || activePointer !== event.pointerId) return
    const rect = root.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top

    if (interaction.type === 'pan') {
      const dx = event.clientX - interaction.startX
      const dy = event.clientY - interaction.startY
      if (!interaction.moved && Math.hypot(dx, dy) <= (store.options.paneDragThreshold ?? 1)) return
      interaction.moved = true
      store.setViewport({
        ...store.viewport,
        x: interaction.viewport.x + dx,
        y: interaction.viewport.y + dy
      })
      return
    }

    interaction.moved = true
    const currentFlow = pointToRendererPoint({ x, y }, [
      store.viewport.x,
      store.viewport.y,
      store.viewport.zoom
    ])
    const a = rendererPointToPoint(interaction.startFlow, [
      store.viewport.x,
      store.viewport.y,
      store.viewport.zoom
    ])
    const b = rendererPointToPoint(currentFlow, [store.viewport.x, store.viewport.y, store.viewport.zoom])
    store.setSelectionRect(getSelectionRect(a, b))

    // auto-pan while the marquee approaches the edge of the viewport
    const [panX, panY] = calcAutoPan({ x, y }, { width: rect.width, height: rect.height })
    if (store.options.autoPanOnSelection !== false && (panX || panY)) {
      store.setViewport({
        ...store.viewport,
        x: store.viewport.x + panX,
        y: store.viewport.y + panY
      })
    }
  }

  function onpointerup(event: PointerEvent) {
    if (!interaction || !root || activePointer !== event.pointerId) return
    const current = interaction
    activePointer = null
    interaction = null
    store.setSelectionRect(null)
    root.style.cursor = ''
    if (root.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId)
    if (event.type !== 'pointerup') return

    if (current.type === 'marquee') {
      const finish = flowPoint(event.clientX, event.clientY)
      const selection = getSelectionRect(current.startFlow, finish)
      if (current.moved) store.selectInRect(selection, selectionMode ?? store.options.selectionMode)
      return
    }

    if (!current.moved) store.clearSelection()
  }

  function wheel(node: HTMLElement) {
    const handler = (event: WheelEvent) => {
      if (event.defaultPrevented || isInteractive(event.target)) return
      event.preventDefault()
      const rect = node.getBoundingClientRect()
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      const zoomGesture = event.ctrlKey || event.metaKey || (!event.deltaX && !event.shiftKey)
      if (zoomGesture) {
        store.setViewport(
          zoomFromWheel(store.viewport, event, point, isMacOs(), store.options.minZoom, store.options.maxZoom)
        )
      } else {
        store.setViewport({
          ...store.viewport,
          x: store.viewport.x - (event.deltaX || event.deltaY),
          y: store.viewport.y - (event.deltaX ? event.deltaY : 0)
        })
      }
    }
    node.addEventListener('wheel', handler, { passive: false })
    return {
      destroy() {
        node.removeEventListener('wheel', handler)
      }
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      store.options.disableKeyboardA11y ||
      isInteractive(event.target)
    )
      return
    if (event.target instanceof Element && event.target.closest('[data-flow-root]') !== root) return
    if (event.key === ' ') spacePressed = true
    if (event.key === 'Shift') store.selectionKeyPressed = true
    if (event.key === 'Meta' || event.key === 'Control') store.multiSelectionKeyPressed = true
    if (event.key === 'Escape') store.clearSelection()
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      store.deleteElements({ nodes: store.selectedNodes, edges: store.selectedEdges })
    }
    if (event.key.startsWith('Arrow') && !event.shiftKey) {
      const direction: Record<string, { x: number; y: number }> = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 }
      }
      const delta = direction[event.key]
      if (delta) {
        event.preventDefault()
        store.moveSelectedNodes(delta)
      }
    }
  }

  function onkeyup(event: KeyboardEvent) {
    if (event.key === ' ') spacePressed = false
    if (event.key === 'Shift') store.selectionKeyPressed = false
    if (event.key === 'Meta' || event.key === 'Control') store.multiSelectionKeyPressed = false
  }

  function resetKeys() {
    spacePressed = false
    store.selectionKeyPressed = false
    store.multiSelectionKeyPressed = false
  }
</script>

<svelte:window onblur={resetKeys} />

<!-- The application owns keyboard shortcuts only while focus is inside this canvas. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  bind:this={root}
  bind:clientWidth={width}
  bind:clientHeight={height}
  class="flow"
  data-flow-root
  role="application"
  tabindex="0"
  {onkeydown}
  {onkeyup}
  onfocusout={(e) => {
    if (!root?.contains(e.relatedTarget as Node | null)) resetKeys()
  }}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
  onlostpointercapture={onpointerup}
  use:wheel
>
  <div
    class="flow-viewport"
    style:transform={`translate(${store.viewport.x}px, ${store.viewport.y}px) scale(${store.viewport.zoom})`}
  >
    <EdgeLayer {edgeTypes} />
    <ConnectionLine />
    <div class="flow-nodes">
      {#each [...store.visibleNodes.values()] as node (node.id)}
        <NodeWrapper {node} nodeTypes={resolvedNodeTypes} />
      {/each}
    </div>
  </div>

  <EdgeLabels children={edgeLabel} />

  {#if store.selectionRect}
    <div
      class="flow-selection"
      style:left={`${store.selectionRect.x}px`}
      style:top={`${store.selectionRect.y}px`}
      style:width={`${store.selectionRect.width}px`}
      style:height={`${store.selectionRect.height}px`}
    ></div>
  {/if}

  {@render children?.()}

  <div class="flow-live" aria-live="assertive" aria-atomic="true">{store.ariaLive}</div>
</div>

<style>
  .flow {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #f7f7f9;
    outline: none;
    touch-action: none;
    z-index: 0;
  }
  .flow:focus-visible {
    outline: 2px solid #6657fe;
    outline-offset: -2px;
  }
  .flow-viewport {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    z-index: 1;
    transform-origin: 0 0;
  }
  .flow-nodes {
    position: absolute;
    top: 0;
    left: 0;
  }
  .flow-selection {
    position: absolute;
    z-index: 5000;
    pointer-events: none;
    background: #4435f41a;
    border: 1px solid #4435f4;
    border-radius: 2px;
  }
  .flow-live {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    clip-path: inset(100%);
    border: 0;
  }
</style>
