<script lang="ts">
  import type { Snippet } from 'svelte'
  import { getEdgeLabelPosition } from '../edges'
  import { useFlow } from '../hooks.svelte'

  let {
    edgeId,
    alignX = 'center',
    alignY = 'center',
    visible,
    class: className = '',
    children
  }: {
    edgeId: string
    alignX?: 'left' | 'center' | 'right'
    alignY?: 'top' | 'center' | 'bottom'
    visible?: boolean
    class?: string
    children?: Snippet
  } = $props()

  const store = useFlow()
  const edge = $derived(store.visibleEdges.get(edgeId))
  const active = $derived(typeof visible === 'boolean' ? visible : !!edge?.selected)
  const percentX = { left: 0, center: 50, right: 100 }
  const percentY = { top: 0, center: 50, bottom: 100 }

  const position = $derived.by(() => {
    if (!edge) return null
    const label = getEdgeLabelPosition(edge)
    return {
      x: label.x * store.viewport.zoom + store.viewport.x,
      y: label.y * store.viewport.zoom + store.viewport.y
    }
  })
</script>

{#if active && edge && position}
  <div
    class={['flow-edge-toolbar', className]}
    style:transform={`translate(${position.x}px, ${position.y}px) scale(${1 / store.viewport.zoom}) translate(${-percentX[alignX]}%, ${-percentY[alignY]}%)`}
    style:z-index={(edge.zIndex ?? 0) + 1}
    role="toolbar"
  >
    {@render children?.()}
  </div>
{/if}

<style>
  .flow-edge-toolbar {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 4px;
    border-radius: 9px;
    background: #fff;
    transform-origin: 0 0;
    box-shadow:
      0 4px 18px #1314290d,
      0 1px 4px #1314290a,
      0 0 0 1px #1314290a;
    white-space: nowrap;
  }
  .flow-edge-toolbar :global(button) {
    border: 0;
    background: transparent;
    border-radius: 6px;
    min-width: 28px;
    min-height: 28px;
    padding: 0 7px;
    font: inherit;
    font-size: 12px;
    color: #484851;
    cursor: pointer;
  }
  .flow-edge-toolbar :global(button:hover) {
    background: #f4f4f6;
  }
</style>
