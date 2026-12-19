<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getBoundsOfRects, nodeToRect } from '../geometry'
  import { useFlow } from '../hooks.svelte'

  let {
    width = 200,
    height = 150,
    position = 'bottom-right',
    nodeColor = '#9389fa',
    selectedColor = '#4435f4',
    groupColor = '#c9c3fb',
    maskColor = '#ffffffb3',
    class: className = ''
  }: {
    width?: number
    height?: number
    position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
    nodeColor?: string
    selectedColor?: string
    groupColor?: string
    maskColor?: string
    class?: string
  } = $props()

  const store = useFlow()

  const rects = $derived(
    [...store.nodeLookup.values()]
      .filter((node) => !node.hidden)
      .map((node) => ({
        id: node.id,
        rect: nodeToRect(node),
        selected: !!node.selected,
        group: node.internals.isParent || node.type === 'group',
        z: node.internals.z
      }))
      .sort((a, b) => Number(b.group) - Number(a.group) || a.z - b.z)
  )

  const viewBB = $derived({
    x: -store.viewport.x / store.viewport.zoom,
    y: -store.viewport.y / store.viewport.zoom,
    width: store.width / store.viewport.zoom,
    height: store.height / store.viewport.zoom
  })

  const boundingRect = $derived(
    rects.length
      ? getBoundsOfRects(
          rects.map((item) => item.rect).reduce((bounds, rect) => getBoundsOfRects(bounds, rect)),
          viewBB
        )
      : viewBB
  )

  const viewScale = $derived(Math.max(boundingRect.width / width, boundingRect.height / height) || 1)
  const viewWidth = $derived(viewScale * width)
  const viewHeight = $derived(viewScale * height)
  const offset = $derived(5 * viewScale)
  const x = $derived(boundingRect.x - (viewWidth - boundingRect.width) / 2 - offset)
  const y = $derived(boundingRect.y - (viewHeight - boundingRect.height) / 2 - offset)
  const viewBox = $derived(`${x} ${y} ${viewWidth + offset * 2} ${viewHeight + offset * 2}`)

  function center(event: PointerEvent) {
    const svg = event.currentTarget as SVGSVGElement
    const rect = svg.getBoundingClientRect()
    const px = ((event.clientX - rect.left) / rect.width) * (viewWidth + offset * 2) + x
    const py = ((event.clientY - rect.top) / rect.height) * (viewHeight + offset * 2) + y
    store.setViewport({
      zoom: store.viewport.zoom,
      x: store.width / 2 - px * store.viewport.zoom,
      y: store.height / 2 - py * store.viewport.zoom
    })
  }
</script>

<div class={['flow-minimap', position, className]}>
  <svg {width} {height} {viewBox} role="img" aria-label={m.flow_minimap()} onpointerdown={center}>
    {#each rects as item (item.id)}
      <rect
        x={item.rect.x}
        y={item.rect.y}
        width={Math.max(1, item.rect.width)}
        height={Math.max(1, item.rect.height)}
        rx={2}
        fill={item.selected ? selectedColor : item.group ? groupColor : nodeColor}
      />
    {/each}
    <path
      d={`M${x - offset},${y - offset}h${viewWidth + offset * 2}v${viewHeight + offset * 2}h${-viewWidth - offset * 2}z M${viewBB.x},${viewBB.y}h${viewBB.width}v${viewBB.height}h${-viewBB.width}z`}
      fill={maskColor}
      fill-rule="evenodd"
      pointer-events="none"
    />
  </svg>
</div>

<style>
  .flow-minimap {
    position: absolute;
    z-index: 10;
    padding: 4px;
    border-radius: 8px;
    background: #ffffffd9;
    box-shadow: 0 0 0 1px #1314290d;
  }
  .flow-minimap svg {
    display: block;
    cursor: pointer;
    shape-rendering: crispEdges;
  }
  .top-left {
    top: 10px;
    left: 10px;
  }
  .top-right {
    top: 10px;
    right: 10px;
  }
  .bottom-left {
    bottom: 10px;
    left: 10px;
  }
  .bottom-right {
    right: 10px;
    bottom: 10px;
  }
</style>
