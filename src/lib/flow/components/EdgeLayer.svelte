<script lang="ts">
  import type { Component } from 'svelte'
  import { useFlow } from '../hooks.svelte'
  import Edge from './Edge.svelte'
  import MarkerDefinition from './MarkerDefinition.svelte'

  let { edgeTypes = {} }: { edgeTypes?: Record<string, Component<any>> } = $props()
  const store = useFlow()
  const edges = $derived([...store.visibleEdges.values()].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0)))
</script>

<svg class="flow-edges" aria-hidden="true">
  <MarkerDefinition />
  {#each edges as edge (edge.id)}
    <Edge {edge} {edgeTypes} />
  {/each}
</svg>

<style>
  .flow-edges {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
</style>
