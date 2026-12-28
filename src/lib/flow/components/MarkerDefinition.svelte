<script lang="ts">
  import { markerFill, markerPoints, markerSize } from '../markers'
  import { useFlow } from '../hooks.svelte'

  const store = useFlow()
</script>

<defs>
  {#each store.markers as marker (marker.id)}
    {@const size = markerSize(marker)}
    <marker
      id={marker.id}
      class="flow-arrowhead"
      markerWidth={String(size.width)}
      markerHeight={String(size.height)}
      viewBox="-10 -10 20 20"
      markerUnits={marker.markerUnits ?? 'strokeWidth'}
      orient={marker.orient ?? 'auto-start-reverse'}
      refX="0"
      refY="0"
    >
      <polyline
        points={markerPoints(marker.type)}
        fill={markerFill(marker.type, marker.color)}
        stroke={marker.type === 'arrow' ? (marker.color ?? 'currentColor') : 'none'}
        stroke-width={marker.strokeWidth}
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </marker>
  {/each}
</defs>
