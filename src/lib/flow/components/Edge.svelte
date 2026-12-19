<script lang="ts">
  import type { Component } from 'svelte'
  import { getEdgeMarkerUrl } from '../edges'
  import { getEdgePath } from '../paths'
  import { useFlow } from '../hooks.svelte'
  import type { EdgeLayouted, EdgeProps } from '../types'
  import BaseEdge from './BaseEdge.svelte'

  let {
    edge,
    edgeTypes = {}
  }: {
    edge: EdgeLayouted
    edgeTypes?: Record<string, Component<any>>
  } = $props()

  const store = useFlow()
  const EdgeComponent = $derived(edgeTypes[edge.type ?? 'default'])
  const [path] = $derived(
    getEdgePath(edge.type, {
      sourceX: edge.sourceX,
      sourceY: edge.sourceY,
      sourcePosition: edge.sourcePosition,
      targetX: edge.targetX,
      targetY: edge.targetY,
      targetPosition: edge.targetPosition,
      ...(edge.pathOptions ?? {})
    })
  )

  const markerStart = $derived(getEdgeMarkerUrl(edge.markerStart, store.flowId))
  const markerEnd = $derived(getEdgeMarkerUrl(edge.markerEnd, store.flowId))
  const selected = $derived(!!edge.selected)
  const edgeProps = $derived<EdgeProps>({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    data: edge.data,
    label: edge.label,
    style: edge.style,
    labelStyle: edge.labelStyle,
    sourceX: edge.sourceX,
    sourceY: edge.sourceY,
    targetX: edge.targetX,
    targetY: edge.targetY,
    sourcePosition: edge.sourcePosition,
    targetPosition: edge.targetPosition,
    animated: !!edge.animated,
    selected,
    selectable: edge.selectable ?? true,
    deletable: edge.deletable ?? true,
    isConnectable: true,
    sourceHandleId: edge.sourceHandle ?? null,
    targetHandleId: edge.targetHandle ?? null,
    markerStart: markerStart ?? '',
    markerEnd: markerEnd ?? '',
    interactionWidth: edge.interactionWidth ?? 20
  })

  function onclick(event: MouseEvent) {
    event.stopPropagation()
    if (event.currentTarget instanceof Element)
      event.currentTarget.closest<HTMLElement>('[data-flow-root]')?.focus({ preventScroll: true })
    if ((edge.selectable ?? store.options.elementsSelectable) !== false)
      store.selectEdge(edge.id, event.ctrlKey || event.metaKey)
  }
</script>

{#if !edge.hidden}
  <g class={['flow-edge', { selected, animated: edge.animated }]} style:z-index={edge.zIndex}>
    {#if EdgeComponent}
      <EdgeComponent {...edgeProps} />
    {:else}
      <BaseEdge
        id={edge.id}
        {path}
        {markerStart}
        {markerEnd}
        interactionWidth={edge.interactionWidth ?? 20}
        {selected}
        style={edge.style}
        {onclick}
      />
    {/if}
  </g>
{/if}

<style>
  .flow-edge {
    pointer-events: none;
  }
  .flow-edge :global(.flow-edge-interaction) {
    pointer-events: stroke;
  }
  .flow-edge.animated :global(.flow-edge-path) {
    stroke-dasharray: 6 6;
    animation: flow-dash 700ms linear infinite;
  }
  @keyframes flow-dash {
    to {
      stroke-dashoffset: -12;
    }
  }
</style>
