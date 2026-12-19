<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { Maximize, Minus, Plus } from '@lucide/svelte'

  let {
    zoom,
    minZoom,
    maxZoom,
    selecting,
    canFrame,
    scale,
    fit,
    fitSelection
  }: {
    zoom: number
    minZoom: number
    maxZoom: number
    selecting: boolean
    canFrame: boolean
    scale: (factor: number) => void
    fit: () => void
    fitSelection: () => void
  } = $props()

  const percent = $derived(`${zoom < 0.01 ? Number((zoom * 100).toPrecision(1)) : Math.round(zoom * 100)}%`)
  const frameLabel = $derived(selecting ? m.editor_fit_selection() : m.editor_fit_slide())
</script>

<div class="zoom" role="group" aria-label={m.editor_zoom()}>
  <button
    class="tool"
    aria-label={m.editor_zoom_out()}
    data-tip={m.editor_zoom_out()}
    disabled={zoom <= minZoom}
    onclick={() => scale(0.8)}
  >
    <Minus size={15} />
  </button>
  {#if canFrame}
    <button
      class="tool percent"
      aria-label={percent + ' · ' + frameLabel}
      title={frameLabel}
      onclick={fitSelection}
    >
      <span>{percent}</span>
      <span class="hint" aria-hidden="true">{m.editor_fit()}</span>
    </button>
  {:else}
    <span class="percent">{percent}</span>
  {/if}
  <button
    class="tool"
    aria-label={m.editor_zoom_in()}
    data-tip={m.editor_zoom_in()}
    disabled={zoom >= maxZoom}
    onclick={() => scale(1.25)}
  >
    <Plus size={15} />
  </button>
</div>
<button class="tool fit" data-tip={m.editor_fit_all()} aria-label={m.editor_fit_all()} onclick={fit}>
  <Maximize size={16} />
</button>

<style>
  .zoom {
    display: flex;
    align-items: center;
    background: #f5f5f7;
    border-radius: var(--button-radius);
    color: #34343c;
  }
  .zoom .tool:not(.percent) {
    --tool-width: calc(var(--button-size) - 4px);
  }
  .percent {
    width: 48px;
    font-size: 12px;
    font-weight: 580;
    text-align: center;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
  }
  button.percent {
    display: grid;
    width: max-content;
    --tool-width: 48px;
  }
  button.percent span {
    grid-area: 1 / 1;
  }
  .hint {
    opacity: 0;
    color: var(--accent);
  }
  .percent:focus-visible span:first-child {
    opacity: 0;
  }
  .percent:focus-visible .hint {
    opacity: 1;
  }
  @container (max-width: 300px) {
    button.percent {
      --tool-width: 40px;
    }
    .percent {
      width: 40px;
      font-size: 11px;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .percent:hover span:first-child {
      opacity: 0;
    }
    .percent:hover .hint {
      opacity: 1;
    }
    .zoom button:enabled:hover {
      background: #eaeaf0;
    }
  }
</style>
