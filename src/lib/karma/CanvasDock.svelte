<script lang="ts">
  import {
    Layers,
    SlidersHorizontal,
    X,
    Search,
    Undo2,
    Redo2,
    LockKeyhole,
    ArrowLeftRight
  } from '@lucide/svelte'
  import { m } from '#lib/paraglide/messages.js'
  import { buildTree } from './canvas'
  import type { CanvasSession } from './canvas-operations'
  import CanvasInspector from './CanvasInspector.svelte'

  let {
    doc,
    session,
    selection,
    selectionLabel,
    panel = $bindable(),
    revision,
    select,
    hover,
    change,
    allowed,
    beforeOpen
  }: {
    doc: Document
    session: CanvasSession
    selection: Element[]
    selectionLabel: string
    panel: 'layers' | 'style' | null
    revision: number
    select: (node: Element | null, add: boolean) => void
    hover: (node: Element | null) => void
    change: (property: string, value: string | null) => void
    allowed: (node: Element) => boolean
    beforeOpen: () => void
  } = $props()
  const selected = $derived(selection[0] ?? null)
  let query = $state('')
  let left = $state(false)
  const layers = $derived.by(() => {
    void revision
    return panel === 'layers' ? buildTree(doc.body) : []
  })
  const search = $derived(query.trim().toLocaleLowerCase())
  const filtered = $derived(
    search
      ? layers.filter(({ label, text }) => (label + ' ' + text).toLocaleLowerCase().includes(search))
      : layers
  )
  function close() {
    hover(null)
    panel = null
    doc.defaultView?.focus()
  }
  function toggle(next: 'layers' | 'style') {
    if (next === panel) return close()
    beforeOpen()
    hover(null)
    query = ''
    const bounds = selected?.getBoundingClientRect()
    left = !!bounds && bounds.left + bounds.width / 2 > doc.documentElement.clientWidth / 2
    panel = next
  }
  function key(event: KeyboardEvent) {
    if (event.isComposing) return
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') return
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      if (panel) {
        select(null, false)
        close()
      } else session.exit()
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (keep canvas shortcuts out of form fields) -->
<div class="controls" onkeydown={key}>
  {#if panel}
    <section
      class="canvas-panel"
      class:left
      aria-label={panel === 'layers' ? m.editor_layers() : m.editor_style()}
    >
      <header>
        <strong>{panel === 'layers' ? m.editor_layers() : m.editor_style()}</strong>
        {#if panel === 'style' && selected}<code>{selectionLabel}</code>{/if}
        <button
          type="button"
          class="side"
          aria-label={m.editor_panel_side()}
          title={m.editor_panel_side()}
          onclick={() => (left = !left)}
        >
          <ArrowLeftRight size={14} />
        </button>
        <button type="button" aria-label={m.editor_close()} title={m.editor_close()} onclick={close}>
          <X size={16} />
        </button>
      </header>
      {#if panel === 'layers'}
        <label class="search">
          <Search size={14} /><input
            type="search"
            bind:value={query}
            placeholder={m.gallery_search()}
            aria-label={m.editor_search_layers()}
          />
        </label>
        <div class="list">
          {#each filtered as layer (layer.el)}
            {@const locked = !allowed(layer.el)}
            <button
              class="layer"
              type="button"
              disabled={locked}
              aria-pressed={selection.includes(layer.el)}
              style:padding-inline-start={8 + (query ? 0 : Math.min(layer.depth, 8) * 10) + 'px'}
              onpointerenter={() => hover(layer.el)}
              onpointerleave={() => hover(null)}
              onfocus={() => hover(layer.el)}
              onblur={() => hover(null)}
              onclick={(event) => {
                const add = event.shiftKey || event.ctrlKey || event.metaKey
                select(layer.el, add)
                if (!add) close()
              }}
            >
              <code>{layer.label}</code>
              <span>{layer.text.slice(0, 80)}</span>
              {#if locked}<LockKeyhole size={12} />{/if}
            </button>
          {:else}
            <p>{m.gallery_no_results()}</p>
          {/each}
        </div>
      {:else if selected}
        <div class="list">
          {#key selected}
            <CanvasInspector element={selected} {revision} {change} />
          {/key}
        </div>
      {:else}
        <p>{m.editor_select_element()}</p>
      {/if}
    </section>
  {/if}
  <div class="dock" role="group" aria-label={m.editor_canvas_tools()}>
    <button
      type="button"
      aria-label={m.editor_layers()}
      title={m.editor_layers()}
      aria-expanded={panel === 'layers'}
      onclick={() => toggle('layers')}
    >
      <Layers size={16} /><span>{m.editor_layers()}</span>
    </button>
    <button
      type="button"
      aria-label={m.editor_style()}
      title={m.editor_style()}
      aria-expanded={panel === 'style'}
      onclick={() => toggle('style')}
    >
      <SlidersHorizontal size={16} /><span>{m.editor_style()}</span>
    </button>
    <i></i>
    <button
      type="button"
      title={m.editor_project_undo()}
      aria-label={m.editor_project_undo()}
      disabled={session.saving}
      onclick={() => {
        close()
        session.step('undo')
      }}
    >
      <Undo2 size={16} />
    </button>
    <button
      type="button"
      title={m.editor_project_redo()}
      aria-label={m.editor_project_redo()}
      disabled={session.saving}
      onclick={() => {
        close()
        session.step('redo')
      }}
    >
      <Redo2 size={16} />
    </button>
  </div>
</div>

<style>
  .controls {
    color: #27272a;
  }
  section,
  .dock {
    position: absolute;
    z-index: 4;
    pointer-events: auto;
    border-radius: 12px;
    background: white;
    box-shadow:
      0 0 0 1px #17172416,
      0 4px 16px #17172414,
      0 1px 3px #1717240a;
  }
  .dock {
    top: calc(100% + 10px);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 5px;
    max-width: calc(100cqw - 108px);
    overflow-x: auto;
  }
  button {
    min-height: 30px;
    min-width: 30px;
    padding: 0;
    border-radius: 7px;
    font-size: 12px;
  }
  .dock button {
    padding: 0 7px;
    flex: none;
  }
  .dock button[aria-expanded='true'],
  .layer[aria-pressed='true'] {
    color: #075ba9;
    background: #eaf3ff;
  }
  i {
    width: 1px;
    height: 16px;
    margin-inline: 3px;
    background: #e4e4e7;
  }
  section {
    display: flex;
    flex-direction: column;
    bottom: 8px;
    right: 8px;
    width: min(284px, calc(100% - 16px));
    max-height: min(420px, calc(50cqh + 50% - 36px));
    padding: 8px;
    gap: 4px;
    font-size: 13px;
  }
  section.left {
    left: 8px;
    right: auto;
  }
  header {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-left: 6px;
  }
  .side {
    margin-left: auto;
  }
  .search {
    font-weight: 450;
    display: flex;
    align-items: center;
    gap: 6px;
    background: #f4f4f6;
    border-radius: 7px;
    padding: 0 9px;
    margin: 2px 0;
  }
  .search:focus-within {
    box-shadow: inset 0 0 0 2px #0875e1;
  }
  input {
    font-size: 13px;
    width: 100%;
    height: 32px;
    padding: 0;
    outline: none;
  }
  .list {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 2px;
  }
  .layer {
    width: 100%;
    justify-content: flex-start;
    padding-right: 7px;
  }
  code,
  .layer span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  code {
    font-size: 11px;
    color: #62626c;
  }
  header code {
    margin-left: 4px;
  }
  .layer code {
    flex: none;
    max-width: 55%;
  }
  .layer span {
    flex: 1;
    text-align: left;
  }
  p {
    padding: 18px 8px;
    text-align: center;
    color: #62626c;
  }
  @container (max-width: 600px) and (min-height: 400px) {
    section,
    section.left {
      inset: calc(100% + 64px) auto auto 50%;
      width: min(360px, 100cqw - 24px);
      max-height: min(420px, calc(100cqh - 100% - 120px));
      transform: translateX(-50%);
    }
    .side {
      display: none;
    }
    header button:last-child {
      margin-left: auto;
    }
    .layer {
      min-height: 36px;
    }
  }
  @container (max-width: 480px) {
    .dock span {
      display: none;
    }
    .dock button {
      min-height: 34px;
      min-width: 34px;
    }
  }
  @media (prefers-contrast: more) {
    section,
    .dock {
      border: 1px solid currentColor;
    }
  }
</style>
