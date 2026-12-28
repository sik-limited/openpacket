<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { ArrowLeftRight } from '@lucide/svelte'
  import { untrack } from 'svelte'
  import {
    convertSize,
    formatSize,
    pagePresets,
    presetIds,
    rotateSize,
    sameSize,
    sizeLimits,
    type PageSize,
    type Preset
  } from './page-format'

  let { size = $bindable(), label }: { size: PageSize; label: string } = $props()
  const labels: Record<Preset, string> = {
    hd: 'HD · 16:9',
    'full-hd': 'Full HD · 16:9',
    '4k': '4K UHD · 16:9',
    '4:3': '4:3',
    '16:10': '16:10',
    square: '1:1',
    '4:5': '4:5',
    '9:16': '9:16',
    a3: 'A3',
    a4: 'A4',
    a5: 'A5',
    letter: 'US Letter',
    tabloid: 'US Tabloid'
  }
  const groups = [
    { name: m.size_screen(), ids: presetIds.filter((id) => pagePresets[id].unit === 'px') },
    { name: m.size_print(), ids: presetIds.filter((id) => pagePresets[id].unit === 'mm') }
  ]
  const match = (s: PageSize) =>
    presetIds.find((id) => sameSize(pagePresets[id], s)) ??
    presetIds.find((id) => sameSize(rotateSize(pagePresets[id]), s)) ??
    'custom'
  let choice = $state<Preset | 'custom'>(untrack(() => match(size)))
  const limits = $derived(sizeLimits[size.unit])
  function choose(id: Preset | 'custom') {
    choice = id
    if (id !== 'custom') size = { ...pagePresets[id] }
  }
  function rotate() {
    size = rotateSize(size)
    if (choice !== 'custom') choice = match(size)
  }
</script>

<div class="picker">
  <div class="preset">
    <label>
      {label}
      <select value={choice} onchange={(e) => choose(e.currentTarget.value as Preset | 'custom')}>
        {#each groups as group}
          <optgroup label={group.name}>
            {#each group.ids as id}
              <option value={id}>{labels[id]} · {formatSize(id === choice ? size : pagePresets[id])}</option>
            {/each}
          </optgroup>
        {/each}
        <option value="custom">{m.size_custom()}</option>
      </select>
    </label>
    <button
      type="button"
      class="rotate"
      aria-label={m.size_rotate()}
      title={m.size_rotate()}
      disabled={!size.width || !size.height || size.width === size.height}
      onclick={rotate}
    >
      <ArrowLeftRight size={17} />
    </button>
  </div>
  {#if choice === 'custom'}
    <div class="custom">
      <label>{m.size_width()}<input type="number" required {...limits} bind:value={size.width} /></label>
      <label>{m.size_height()}<input type="number" required {...limits} bind:value={size.height} /></label>
      <label>
        {m.size_unit()}<select
          value={size.unit}
          disabled={!size.width || !size.height}
          onchange={(e) => (size = convertSize(size, e.currentTarget.value as PageSize['unit']))}
        >
          <option value="px">px</option><option value="mm">mm</option>
        </select>
      </label>
    </div>
  {/if}
</div>

<style>
  .picker {
    display: grid;
    gap: 12px;
    min-width: 0;
  }
  .preset,
  .custom {
    display: grid;
    align-items: end;
    gap: 8px;
  }
  .preset {
    grid-template-columns: minmax(0, 1fr) 44px;
  }
  .custom {
    grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(78px, 0.68fr);
  }
  label {
    min-width: 0;
  }
  .rotate {
    height: 45px;
    background: #f4f4f6;
  }
  .rotate:hover:not(:disabled) {
    background: #e9e9ed;
  }
  select,
  input {
    padding-inline: 10px;
  }
  @media (max-width: 480px) {
    select,
    input {
      font-size: 16px;
      padding-inline: 6px;
    }
  }
</style>
