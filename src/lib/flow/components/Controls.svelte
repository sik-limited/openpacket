<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { useFlow } from '../hooks.svelte'
  import { zoomAtPoint } from '../viewport'

  let {
    position = 'bottom-left',
    orientation = 'vertical',
    showZoom = true,
    showFitView = true,
    class: className = ''
  }: {
    position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
    orientation?: 'vertical' | 'horizontal'
    showZoom?: boolean
    showFitView?: boolean
    class?: string
  } = $props()

  const store = useFlow()

  function zoom(factor: number) {
    store.setViewport(
      zoomAtPoint(
        store.viewport,
        factor,
        { x: store.width / 2, y: store.height / 2 },
        store.options.minZoom ?? 0.001,
        store.options.maxZoom ?? Number.POSITIVE_INFINITY
      )
    )
  }
</script>

<div
  class={['flow-controls', position, orientation, className]}
  role="group"
  aria-label={m.editor_board_tools()}
>
  {#if showZoom}
    <button
      type="button"
      aria-label={m.editor_zoom_in()}
      onclick={() => zoom(1.2)}
      disabled={store.viewport.zoom >= (store.options.maxZoom ?? Infinity)}
    >
      +
    </button>
    <button
      type="button"
      aria-label={m.editor_zoom_out()}
      onclick={() => zoom(1 / 1.2)}
      disabled={store.viewport.zoom <= (store.options.minZoom ?? 0)}
    >
      −
    </button>
  {/if}
  {#if showFitView}
    <button type="button" aria-label={m.editor_fit_all()} onclick={() => store.fitView()}>⌂</button>
  {/if}
</div>

<style>
  .flow-controls {
    position: absolute;
    z-index: 10;
    display: flex;
    padding: 3px;
    border-radius: 8px;
    background: #fff;
    box-shadow:
      0 4px 18px #1314290d,
      0 0 0 1px #1314290a;
  }
  .flow-controls.vertical {
    flex-direction: column;
  }
  .flow-controls.horizontal {
    flex-direction: row;
  }
  .flow-controls :global(button) {
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: #484851;
    font-size: 15px;
    line-height: 1;
    cursor: pointer;
  }
  .flow-controls :global(button:hover:not(:disabled)) {
    background: #f4f4f6;
  }
  .flow-controls :global(button:disabled) {
    opacity: 0.35;
    cursor: default;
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
