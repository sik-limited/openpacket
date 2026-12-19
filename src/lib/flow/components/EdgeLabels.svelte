<script lang="ts">
  import type { Snippet } from 'svelte'
  import { useFlow } from '../hooks.svelte'
  import { getEdgePath } from '../paths'
  import type { EdgeLayouted } from '../types'

  let {
    children
  }: {
    children?: Snippet<[EdgeLayouted]>
  } = $props()

  const store = useFlow()
  const labels = $derived(
    [...store.visibleEdges.values()]
      .filter((edge) => edge.label || children)
      .map((edge) => {
        const [, labelX, labelY] = getEdgePath(edge.type, {
          sourceX: edge.sourceX,
          sourceY: edge.sourceY,
          sourcePosition: edge.sourcePosition,
          targetX: edge.targetX,
          targetY: edge.targetY,
          targetPosition: edge.targetPosition,
          ...((edge as EdgeLayouted & { pathOptions?: Record<string, number> }).pathOptions ?? {})
        })
        return {
          edge,
          x: labelX * store.viewport.zoom + store.viewport.x,
          y: labelY * store.viewport.zoom + store.viewport.y
        }
      })
  )
</script>

<div class="flow-edge-labels">
  {#each labels as { edge, x, y } (edge.id)}
    <div
      class="flow-edge-label"
      style:transform={`translate(${x}px, ${y}px) translate(-50%, -50%)`}
      style:z-index={(edge.zIndex ?? 0) + 1}
      role="button"
      tabindex="-1"
      onclick={(event) => {
        event.stopPropagation()
        if ((edge.selectable ?? store.options.elementsSelectable) !== false)
          store.selectEdge(edge.id, event.ctrlKey || event.metaKey)
      }}
      onkeydown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if ((edge.selectable ?? store.options.elementsSelectable) !== false)
            store.selectEdge(edge.id, event.ctrlKey || event.metaKey)
        }
      }}
    >
      {#if edge.label}
        {edge.label}
      {:else if children}
        {@render children(edge)}
      {/if}
    </div>
  {/each}
</div>

<style>
  .flow-edge-labels {
    position: absolute;
    z-index: 2;
    inset: 0;
    pointer-events: none;
  }
  .flow-edge-label {
    position: absolute;
    top: 0;
    left: 0;
    max-width: 200px;
    padding: 2px 6px;
    border-radius: 4px;
    background: #fff;
    color: #505050;
    font-size: 10px;
    line-height: 1.4;
    pointer-events: all;
    cursor: pointer;
    white-space: nowrap;
    box-shadow: 0 0 0 1px #1414270d;
  }
</style>
