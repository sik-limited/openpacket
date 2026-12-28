<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { onDestroy } from 'svelte'
  import { ArrowRight, ArrowDown, Minus, Plus, UnfoldHorizontal } from '@lucide/svelte'
  import type { Project } from '../../../types'
  import type { layoutScope, ApplyLayout, FlowOptions } from '../model/elk-layout'
  let {
    project,
    scope,
    apply,
    close
  }: {
    project: Project
    scope: ReturnType<typeof layoutScope>
    apply: ApplyLayout
    close: () => void
  } = $props()
  const movable = $derived(scope.units.reduce((n, u) => n + u.members.length, 0))
  let mode = $state<FlowOptions['mode']>('right')
  let wrapping = $state(false)
  let wrapEvery = $state<number | undefined>(4)
  const count = $derived(mode === 'free' || !wrapping ? 0 : wrapEvery)
  const validCount = $derived(
    count !== undefined && Number.isSafeInteger(count) && count >= 0 && count <= 5000
  )
  function toggleWrap() {
    if (!wrapping && !wrapEvery) wrapEvery = 4
    wrapping = !wrapping
  }
  function step(delta: number) {
    const next = Math.min(5000, Math.max(0, Math.round(wrapEvery ?? 0) + delta))
    if (next === 0) wrapping = false
    else wrapEvery = next
  }
  let gap = $state(72)
  let busy = $state(false)
  let error = $state('')
  const controller = new AbortController()
  onDestroy(() => controller.abort())

  async function arrange() {
    if (busy || !validCount || scope.units.length < 2) return
    error = ''
    busy = true
    const revision = project.revision
    const target = scope
    const options = { mode, gap, wrapEvery: count }
    try {
      const { runLayout } = await import('../elk-client')
      const positions = await runLayout(target, options, controller.signal)
      if (controller.signal.aborted) return
      if (target !== scope) throw Error(m.editor_canvas_changed())
      await apply(revision, positions)
      if (!controller.signal.aborted) close()
    } catch (e) {
      if (!controller.signal.aborted) error = e instanceof Error ? e.message : m.editor_arrange_failed()
    } finally {
      busy = false
    }
  }
</script>

<fieldset disabled={busy}>
  <div class="segment" role="group" aria-label={m.editor_arrange_mode()}>
    <button aria-pressed={mode === 'right'} onclick={() => (mode = 'right')}>
      <ArrowRight size={14} />{m.editor_horizontal()}
    </button>
    <button aria-pressed={mode === 'down'} onclick={() => (mode = 'down')}>
      <ArrowDown size={14} />{m.editor_vertical()}
    </button>
    <button aria-pressed={mode === 'free'} onclick={() => (mode = 'free')}>
      <UnfoldHorizontal size={14} />{m.editor_separate()}
    </button>
  </div>
  <label class="gap">
    {m.editor_gap()}<input type="range" min="32" max="160" step="8" bind:value={gap} /><output>{gap}</output>
  </label>
  {#if mode !== 'free'}
    <div class="wrap">
      <button
        class="toggle"
        role="switch"
        aria-checked={wrapping}
        aria-label={m.editor_wrap()}
        onclick={toggleWrap}
      >
        <span class="track"></span>{m.editor_wrap()}
        {#if !wrapping}<span class="off">{m.editor_off()}</span>{/if}
      </button>
      {#if wrapping}
        <div
          class="stepper"
          role="group"
          aria-label={mode === 'right' ? m.editor_row_count() : m.editor_column_count()}
        >
          <button aria-label={m.editor_decrement()} onclick={() => step(-1)}><Minus size={14} /></button>
          <label class="amount">
            <input
              type="number"
              min="0"
              max="5000"
              step="1"
              inputmode="numeric"
              aria-label={m.editor_wrap_count()}
              aria-invalid={!validCount}
              bind:value={wrapEvery}
              onfocus={(event) => event.currentTarget.select()}
              oninput={(event) => {
                if (event.currentTarget.valueAsNumber === 0) wrapping = false
              }}
              onkeydown={(e) => {
                if (e.key === 'Enter' && !e.isComposing) {
                  e.preventDefault()
                  void arrange()
                }
              }}
            />
            <span>{mode === 'right' ? m.editor_wrap_row_unit() : m.editor_wrap_column_unit()}</span>
          </label>
          <button aria-label={m.editor_increment()} disabled={wrapEvery === 5000} onclick={() => step(1)}>
            <Plus size={14} />
          </button>
        </div>
      {/if}
    </div>
    {#if !validCount}<p role="alert">{m.editor_wrap_error()}</p>{/if}
  {/if}
  <button class="run" disabled={!validCount} onclick={arrange}>
    {busy ? m.editor_arranging() : m.editor_arrange_count({ count: movable })}
  </button>
</fieldset>
{#if error}<p role="alert">{error}</p>{/if}

<style>
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .segment {
    display: flex;
    width: 100%;
  }
  .segment button {
    flex: 1 1 auto;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
    gap: 4px;
    padding: 0 5px;
    font-size: 13px;
  }
  .gap,
  .wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    padding: 0 8px;
    font-size: 13px;
    font-weight: 520;
  }
  .gap {
    margin-top: 6px;
  }
  .gap input {
    flex: 1;
    min-width: 0;
    padding: 0;
    cursor: pointer;
    accent-color: var(--tool-blue);
  }
  output,
  .off {
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: right;
    min-width: 27px;
  }
  .wrap {
    flex-wrap: wrap;
    justify-content: space-between;
  }
  .toggle {
    font-size: 13px;
    padding: 0;
    min-height: 36px;
    flex: 1;
    justify-content: start;
    gap: 9px;
  }
  .toggle:enabled:hover {
    background: transparent;
  }
  .off {
    margin-left: auto;
    font-size: 11px;
    font-weight: 600;
  }
  .track {
    width: 32px;
    height: 19px;
    padding: 2px;
    border-radius: 999px;
    background: #c6c8ce;
    transition: background-color 140ms ease;
  }
  .track::before {
    content: '';
    display: block;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    background: white;
    box-shadow: 0 1px 3px #15191c33;
    transition: transform 155ms var(--ease);
  }
  .toggle[aria-checked='true'] .track {
    background: var(--tool-blue);
  }
  .toggle[aria-checked='true'] .track::before {
    transform: translateX(13px);
  }
  .stepper {
    display: flex;
    align-items: center;
    padding: 2px;
    background: #f3f4f6;
    border-radius: 9px;
  }
  .stepper button {
    min-height: 28px;
    width: 30px;
    padding: 0;
    border-radius: 7px;
  }
  .stepper button:enabled:hover {
    background: white;
  }
  .amount {
    display: flex;
    gap: 4px;
    align-items: center;
    font-size: 12px;
    padding-right: 7px;
  }
  .amount span {
    color: #62656b;
  }
  .amount input {
    appearance: textfield;
    width: 38px;
    padding: 4px 1px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    background: transparent;
    text-align: right;
    border-radius: 5px;
  }
  .amount input:focus {
    background: white;
    outline: 1.5px solid var(--tool-blue);
    outline-offset: 0;
  }
  .amount input::-webkit-inner-spin-button,
  .amount input::-webkit-outer-spin-button {
    appearance: none;
    margin: 0;
  }
  @container (max-width: 285px) {
    .amount span {
      display: none;
    }
    .gap,
    .wrap {
      padding-inline: 2px;
    }
  }
  .run {
    margin-top: 8px;
    width: 100%;
    font-size: 13px;
    background: var(--tool-blue);
    color: white;
    font-weight: 620;
  }
  .run:enabled:hover {
    background: var(--tool-hover);
  }
  p {
    padding: 8px;
    font-size: 13px;
    line-height: 1.5;
    overflow-wrap: anywhere;
    &:lang(ko) {
      word-break: keep-all;
    }
  }
  p[role='alert'] {
    color: #a1331d;
  }
</style>
