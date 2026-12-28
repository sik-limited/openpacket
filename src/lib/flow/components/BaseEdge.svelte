<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  let {
    id,
    path,
    markerStart,
    markerEnd,
    interactionWidth = 20,
    selected = false,
    class: className = '',
    style,
    onclick
  }: {
    id?: string
    path: string
    markerStart?: string
    markerEnd?: string
    interactionWidth?: number
    selected?: boolean
    class?: string
    style?: string
    onclick?: (event: MouseEvent) => void
  } = $props()
</script>

<path
  {id}
  d={path}
  class={['flow-edge-path', className, { selected }]}
  marker-start={markerStart}
  marker-end={markerEnd}
  fill="none"
  {style}
/>

{#if interactionWidth > 0}
  <path
    d={path}
    stroke-opacity="0"
    stroke-width={interactionWidth}
    fill="none"
    class="flow-edge-interaction"
    role="button"
    tabindex="-1"
    aria-label={m.flow_select_edge()}
    {onclick}
    onkeydown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onclick?.(event as unknown as MouseEvent)
      }
    }}
  />
{/if}

<style>
  .flow-edge-path {
    stroke: #9389fa;
    stroke-width: 1.6;
    stroke-linecap: round;
  }
  .flow-edge-path.selected {
    stroke: #4435f4;
    stroke-width: 2;
  }
  .flow-edge-interaction {
    cursor: pointer;
    pointer-events: stroke;
  }
</style>
