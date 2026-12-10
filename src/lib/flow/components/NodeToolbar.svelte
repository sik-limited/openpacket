<script lang="ts">
  import type { Snippet } from 'svelte'
  import { getNodeToolbarTransform, getNodesBounds } from '../geometry'
  import { useFlow, useNodeId } from '../hooks.svelte'
  import type { Position } from '../types'

  let {
    nodeId,
    position = 'top',
    align = 'center',
    offset = 10,
    visible,
    class: className = '',
    children
  }: {
    nodeId?: string | string[]
    position?: Position
    align?: 'start' | 'center' | 'end'
    offset?: number
    visible?: boolean
    class?: string
    children?: Snippet
  } = $props()

  const store = useFlow()
  const contextNodeId = useNodeId()

  const nodes = $derived.by(() => {
    const ids = Array.isArray(nodeId) ? nodeId : [nodeId ?? contextNodeId]
    return ids.map((id) => (id ? store.getInternalNode(id) : undefined)).filter((node) => !!node)
  })

  const selectedNodeCount = $derived(store.selectedNodes.length)
  const active = $derived(
    typeof visible === 'boolean'
      ? visible
      : nodes.length === 1 && !!nodes[0].selected && selectedNodeCount === 1
  )
  const rect = $derived(nodes.length ? getNodesBounds(nodes) : null)
  const transform = $derived(
    rect ? getNodeToolbarTransform(rect, store.viewport, position, offset, align) : ''
  )
  const zIndex = $derived(nodes.length ? Math.max(...nodes.map((node) => node.internals.z || 5)) + 1 : 1)
</script>

{#if active && rect}
  <div
    class={['flow-node-toolbar', className]}
    data-id={nodes.map((node) => node.id).join(' ')}
    style:transform
    style:z-index={zIndex}
    role="toolbar"
  >
    {@render children?.()}
  </div>
{/if}

<style>
  .flow-node-toolbar {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 4px;
    border-radius: 9px;
    background: #fff;
    box-shadow:
      0 4px 18px #1314290d,
      0 1px 4px #1314290a,
      0 0 0 1px #1314290a;
    transform-origin: 0 0;
    white-space: nowrap;
  }
  .flow-node-toolbar :global(button) {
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
  .flow-node-toolbar :global(button:hover) {
    background: #f4f4f6;
  }
</style>
