<script lang="ts">
  import { useFlow } from '../hooks.svelte'
  import { getEdgePath } from '../paths'

  let { type = 'default' }: { type?: string } = $props()
  const store = useFlow()

  const path = $derived.by(() => {
    const connection = store.connection
    if (!connection.inProgress || !connection.from || !connection.to) return ''
    return getEdgePath(type, {
      sourceX: connection.from.x,
      sourceY: connection.from.y,
      sourcePosition: connection.fromPosition ?? 'right',
      targetX: connection.to.x,
      targetY: connection.to.y,
      targetPosition: connection.toPosition ?? 'left'
    })[0]
  })
</script>

{#if store.connection.inProgress && path}
  <svg class="flow-connectionline" aria-hidden="true">
    <path
      d={path}
      class={[
        'flow-connection-path',
        {
          valid: store.connection.isValid === true,
          invalid: store.connection.isValid === false
        }
      ]}
    />
  </svg>
{/if}

<style>
  .flow-connectionline {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 1001;
    overflow: visible;
    pointer-events: none;
  }
  .flow-connection-path {
    fill: none;
    stroke: #6657fe;
    stroke-width: 1.6;
    stroke-dasharray: 5 5;
  }
  .flow-connection-path.valid {
    stroke: #22c55e;
  }
  .flow-connection-path.invalid {
    stroke: #ef4444;
  }
</style>
