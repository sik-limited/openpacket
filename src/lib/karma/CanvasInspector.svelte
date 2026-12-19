<script lang="ts">
  import { AlignLeft, AlignCenter, AlignRight, RotateCcw } from '@lucide/svelte'
  import { isPositioned } from './canvas-position'
  import { m } from '#lib/paraglide/messages.js'

  let {
    element,
    revision,
    change
  }: {
    element: Element
    revision: number
    change: (property: string, value: string | null) => void
  } = $props()
  // CSSStyleDeclaration is live. Snapshot the exposed properties after a style change.
  const fields = $derived.by(() => {
    void revision
    const style = element.ownerDocument.defaultView!.getComputedStyle(element)
    return {
      size: parseFloat(style.fontSize),
      weight: style.fontWeight,
      align: style.textAlign,
      color: hex(style.color),
      background: hex(style.backgroundColor),
      transparent: style.backgroundColor === 'rgba(0, 0, 0, 0)',
      radius: parseFloat(style.borderTopLeftRadius),
      padding: parseFloat(style.paddingTop),
      opacity: Math.round(Number(style.opacity) * 100),
      inline: Array.from((element as HTMLElement).style)
    }
  })
  function hex(color: string) {
    const rgb = color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    return rgb
      ? '#' +
          rgb
            .slice(1)
            .map((value) => Number(value).toString(16).padStart(2, '0'))
            .join('')
      : '#000000'
  }
  const weights = $derived(
    [...new Set(['100', '200', '300', '400', '500', '600', '700', '800', '900', fields.weight])].sort(
      (a, b) => Number(a) - Number(b)
    )
  )
  const alignments = $derived([
    { value: 'left', label: m.editor_align_left(), icon: AlignLeft },
    { value: 'center', label: m.editor_align_center(), icon: AlignCenter },
    { value: 'right', label: m.editor_align_right(), icon: AlignRight }
  ])
</script>

{#snippet reset(property: string, label: string)}
  <button
    class="reset"
    type="button"
    title={m.editor_reset_property({ label })}
    aria-label={m.editor_reset_property({ label })}
    disabled={!fields.inline.includes(property) &&
      !(property === 'border-radius' && fields.inline.includes('border-top-left-radius')) &&
      !(property === 'padding' && fields.inline.includes('padding-top'))}
    onclick={() => change(property, null)}
  >
    <RotateCcw size={13} />
  </button>
{/snippet}

{#snippet pixels(property: string, label: string, value: number, min: number)}
  <div class="field">
    <label>
      {label}
      <span class="control">
        <input
          type="number"
          aria-label={label}
          {min}
          max="9999"
          step="any"
          value={Number(value.toFixed(2))}
          oninput={(e) => {
            const input = e.currentTarget
            if (Number.isFinite(input.valueAsNumber) && input.validity.valid)
              change(property, input.valueAsNumber + 'px')
          }}
          onblur={(e) => (e.currentTarget.value = String(value))}
        />
        <span>px</span>
      </span>
    </label>
    {@render reset(property, label)}
  </div>
{/snippet}
{#snippet color(property: string, label: string, value: string, transparent = false)}
  <div class="field">
    <label>
      {label}
      <span class="control">
        <input
          type="color"
          class:transparent
          aria-label={label}
          {value}
          oninput={(e) => change(property, e.currentTarget.value)}
        />
        {transparent ? '—' : value.toUpperCase()}
      </span>
    </label>
    {@render reset(property, label)}
  </div>
{/snippet}

<div class="inspector">
  {@render pixels('font-size', m.editor_font_size(), fields.size, 1)}
  <div class="field">
    <label>
      {m.editor_font_weight()}
      <select
        aria-label={m.editor_font_weight()}
        value={fields.weight}
        onchange={(e) => change('font-weight', e.currentTarget.value)}
      >
        {#each weights as weight}
          <option value={weight}>{weight}</option>
        {/each}
      </select>
    </label>
    {@render reset('font-weight', m.editor_font_weight())}
  </div>
  <div class="field">
    <div class="align" role="group" aria-label={m.editor_text_align()}>
      {m.editor_text_align()}
      <div class="control">
        {#each alignments as item}
          <button
            type="button"
            aria-label={item.label}
            title={item.label}
            aria-pressed={fields.align === item.value || (fields.align === 'start' && item.value === 'left')}
            onclick={() => change('text-align', item.value)}
          >
            <item.icon size={15} />
          </button>
        {/each}
      </div>
    </div>
    {@render reset('text-align', m.editor_text_align())}
  </div>
  {@render color('color', m.editor_text_color(), fields.color)}
  {@render color('background-color', m.editor_fill_color(), fields.background, fields.transparent)}
  {@render pixels('padding', m.editor_padding(), fields.padding, 0)}
  {@render pixels('border-radius', m.editor_radius(), fields.radius, 0)}
  <div class="field">
    <label>
      {m.editor_opacity()}
      <span class="control">
        <input
          type="range"
          min="0"
          max="100"
          aria-label={m.editor_opacity()}
          value={fields.opacity}
          oninput={(event) => change('opacity', String(event.currentTarget.valueAsNumber / 100))}
        />
        {fields.opacity}%
      </span>
    </label>
    {@render reset('opacity', m.editor_opacity())}
  </div>
  {#if isPositioned(element)}
    <p>{m.editor_position_hint()}</p>
  {/if}
  {#if fields.inline.includes('translate')}
    <button class="position" type="button" onclick={() => change('translate', null)}>
      <RotateCcw size={13} />{m.editor_reset_position()}
    </button>
  {/if}
</div>

<style>
  .inspector {
    padding: 4px 0 2px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .field,
  label,
  .control,
  .align {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .field {
    min-height: 38px;
  }
  label,
  .align {
    font-size: 13px;
    font-weight: 500;
    flex: 1;
    justify-content: space-between;
  }
  .control,
  select {
    flex: none;
    width: 108px;
    height: 30px;
    padding: 0 7px;
    border-radius: 6px;
    background: #f3f3f6;
    font-size: 12px;
  }
  .align .control {
    gap: 0;
    padding: 2px;
  }
  input {
    font-size: 12px;
    min-width: 0;
    padding: 0;
  }
  input[type='number'],
  input[type='range'] {
    width: 100%;
  }
  input[type='range'] {
    accent-color: #27272a;
  }
  input[type='color'] {
    width: 26px;
    height: 26px;
    cursor: pointer;
  }
  input.transparent {
    background: repeating-conic-gradient(#ccc 0% 25%, #fff 0% 50%) center / 10px 10px;
    height: 20px;
    border-radius: 4px;
  }
  input.transparent::-webkit-color-swatch {
    opacity: 0;
  }
  input.transparent::-moz-color-swatch {
    opacity: 0;
  }
  select {
    border: 1px solid transparent;
    color: inherit;
  }
  button {
    padding: 0;
    min-width: 26px;
    min-height: 26px;
    border-radius: 5px;
  }
  .control button {
    flex: 1;
  }
  button[aria-pressed='true'] {
    background: white;
    box-shadow: 0 1px 3px #1112;
  }
  .reset {
    color: #52525b;
  }
  p {
    font-size: 12px;
    color: #62626c;
    line-height: 1.5;
    margin: 6px 0 2px;
  }
  .position {
    width: 100%;
    margin-top: 6px;
    background: #f3f3f6;
    min-height: 32px;
    font-size: inherit;
  }
  .control:focus-within {
    box-shadow: 0 0 0 2px #0875e1;
  }
  input:focus {
    outline: none;
  }
</style>
