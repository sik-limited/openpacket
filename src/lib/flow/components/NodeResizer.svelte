<script lang="ts">
  import { onDestroy } from 'svelte'
  import { nodeToRect } from '../geometry.ts'
  import { useFlow, useNodeId } from '../hooks.svelte.ts'
  import { resizeRect, type ResizeHandle } from '../resize.ts'
  import type { CoordinateExtent, Rect } from '../types.ts'

  let {
    nodeId,
    isVisible,
    minWidth = 10,
    minHeight = 10,
    maxWidth = Number.MAX_VALUE,
    maxHeight = Number.MAX_VALUE,
    keepAspectRatio = false,
    extent,
    color = '#6657fe',
    class: className = ''
  }: {
    nodeId?: string
    isVisible?: boolean
    minWidth?: number
    minHeight?: number
    maxWidth?: number
    maxHeight?: number
    keepAspectRatio?: boolean
    extent?: CoordinateExtent
    color?: string
    class?: string
  } = $props()

  const store = useFlow()
  const contextNodeId = useNodeId()
  const id = $derived(nodeId ?? contextNodeId ?? '')
  const node = $derived(store.getInternalNode(id))
  const visible = $derived(isVisible ?? !!node?.selected)
  const lineHandles: ResizeHandle[] = ['n', 's', 'e', 'w']
  const cornerHandles: ResizeHandle[] = ['nw', 'ne', 'sw', 'se']

  let cleanup = () => {}

  onDestroy(() => cleanup())

  function toFlow(container: HTMLElement, clientX: number, clientY: number) {
    const bounds = container.getBoundingClientRect()
    const { x, y, zoom } = store.viewport
    return {
      x: (clientX - bounds.left - x) / zoom,
      y: (clientY - bounds.top - y) / zoom
    }
  }

  function start(event: PointerEvent, handle: ResizeHandle) {
    const current = node
    const root = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-flow-root]')
    if (!current || !root || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    event.stopPropagation()

    const startRect = nodeToRect(current) as Rect
    const pointerStart = toFlow(root, event.clientX, event.clientY)
    cleanup()

    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return
      const next = resizeRect(
        startRect,
        pointerStart,
        toFlow(root, moveEvent.clientX, moveEvent.clientY),
        handle,
        {
          minWidth,
          minHeight,
          maxWidth,
          maxHeight,
          keepAspectRatio,
          extent
        }
      )
      const origin = current.origin ?? store.options.nodeOrigin ?? [0, 0]
      store.queueNodeChanges([
        {
          type: 'position',
          id: current.id,
          position: {
            x: current.position.x + (next.x - startRect.x) + (next.width - startRect.width) * origin[0],
            y: current.position.y + (next.y - startRect.y) + (next.height - startRect.height) * origin[1]
          }
        },
        {
          type: 'dimensions',
          id: current.id,
          dimensions: { width: next.width, height: next.height },
          setAttributes: true,
          resizing: true
        }
      ])
    }

    const up = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return
      cleanup()
      const resized = store.getInternalNode(id)
      if (resized) {
        store.queueNodeChanges([
          {
            type: 'dimensions',
            id,
            dimensions: {
              width: resized.measured.width ?? resized.width ?? startRect.width,
              height: resized.measured.height ?? resized.height ?? startRect.height
            },
            setAttributes: true,
            resizing: false
          }
        ])
      }
    }

    cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      cleanup = () => {}
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
</script>

{#if visible && node}
  <div
    class={['flow-node-resizer', 'nodrag', className]}
    style:--flow-resizer-color={color}
    style:--flow-resizer-scale={Math.max(1 / store.viewport.zoom, 1)}
  >
    {#each lineHandles as handle (handle)}
      <div
        class={['flow-resize-line', handle]}
        role="presentation"
        onpointerdown={(event) => start(event, handle)}
      ></div>
    {/each}
    {#each cornerHandles as handle (handle)}
      <div
        class={['flow-resize-handle', handle]}
        role="presentation"
        onpointerdown={(event) => start(event, handle)}
      ></div>
    {/each}
  </div>
{/if}

<style>
  .flow-node-resizer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .flow-resize-line,
  .flow-resize-handle {
    position: absolute;
    pointer-events: all;
    box-sizing: border-box;
  }
  .flow-resize-line {
    background: var(--flow-resizer-color);
    opacity: 0.45;
  }
  .flow-resize-line.n,
  .flow-resize-line.s {
    left: 0;
    width: 100%;
    height: 4px;
    cursor: ns-resize;
  }
  .flow-resize-line.n {
    top: -2px;
  }
  .flow-resize-line.s {
    bottom: -2px;
  }
  .flow-resize-line.e,
  .flow-resize-line.w {
    top: 0;
    width: 4px;
    height: 100%;
    cursor: ew-resize;
  }
  .flow-resize-line.e {
    right: -2px;
  }
  .flow-resize-line.w {
    left: -2px;
  }
  .flow-resize-handle {
    width: 8px;
    height: 8px;
    border: 1.5px solid var(--flow-resizer-color);
    border-radius: 2px;
    background: #fff;
    transform: translate(-50%, -50%) scale(var(--flow-resizer-scale));
  }
  .flow-resize-handle.nw {
    top: 0;
    left: 0;
    cursor: nwse-resize;
  }
  .flow-resize-handle.ne {
    top: 0;
    left: 100%;
    cursor: nesw-resize;
  }
  .flow-resize-handle.sw {
    top: 100%;
    left: 0;
    cursor: nesw-resize;
  }
  .flow-resize-handle.se {
    top: 100%;
    left: 100%;
    cursor: nwse-resize;
  }
</style>
