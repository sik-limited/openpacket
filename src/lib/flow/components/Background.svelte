<script lang="ts">
  import { useFlow } from '../hooks.svelte'

  let {
    gap = 20,
    size = 1,
    color = '#d9d9e3',
    variant = 'dots'
  }: {
    gap?: number
    size?: number
    color?: string
    variant?: 'dots' | 'lines'
  } = $props()

  const store = useFlow()
  const uid = $props.id()
  const patternId = $derived(`flow-background-${uid}`)
  const scaledGap = $derived(Math.max(1, gap * store.viewport.zoom))
  const scaledSize = $derived(Math.max(0.5, size * store.viewport.zoom))
</script>

<svg class="flow-background" aria-hidden="true">
  <pattern
    id={patternId}
    x={store.viewport.x % scaledGap}
    y={store.viewport.y % scaledGap}
    width={scaledGap}
    height={scaledGap}
    patternUnits="userSpaceOnUse"
  >
    {#if variant === 'dots'}
      <circle cx={scaledGap / 2} cy={scaledGap / 2} r={scaledSize} fill={color} />
    {:else}
      <path
        d={`M ${scaledGap} 0 L 0 0 0 ${scaledGap}`}
        fill="none"
        stroke={color}
        stroke-width={scaledSize}
      />
    {/if}
  </pattern>
  <rect width="100%" height="100%" fill={`url(#${patternId})`} />
</svg>

<style>
  .flow-background {
    position: absolute;
    z-index: 0;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
</style>
