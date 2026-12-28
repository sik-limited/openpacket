<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { ChevronRight, Copy, Pencil, Plus, Trash2 } from '@lucide/svelte'
  import type { Snippet } from 'svelte'
  import Dialog from '../../../Dialog.svelte'
  import ContextMenu from '../../../ui/ContextMenu.svelte'
  import { contextTrigger } from '../../../ui/context-trigger'
  import type { SubmissionRoute } from '../submission-routes'

  let {
    routes,
    active,
    expanded,
    toggle,
    edit,
    change,
    busy,
    outline
  }: {
    routes: SubmissionRoute[]
    active?: string
    expanded?: string
    toggle: (id: string) => void
    edit: (id?: string) => void
    change: (id: string, action: 'duplicate' | 'delete') => void
    busy: boolean
    outline: Snippet<[string[]]>
  } = $props()

  let menu: ContextMenu
  let targetId = $state('')
  let confirming = $state(false)
  const target = $derived(routes.find((route) => route.id === targetId))
</script>

<div class="routes">
  {#each routes as route (route.id)}
    {@const selected = active === route.id}
    {@const open = selected && expanded === route.id}
    <div class="item" class:selected>
      <button
        class="route"
        aria-pressed={selected}
        aria-expanded={open}
        aria-haspopup="menu"
        onclick={() => toggle(route.id)}
        use:contextTrigger={(anchor) => {
          targetId = route.id
          void menu.open(anchor)
        }}
      >
        <span class="chevron"><ChevronRight size={14} /></span>
        <span class="name">{route.name}</span>
        <span class="meta">{m.editor_slide_count({ count: route.order.length })}</span>
      </button>
      {#if selected}
        <button class="edit" aria-label={m.editor_edit_composition()} onclick={() => edit(route.id)}>
          <Pencil size={12} /><span>{m.editor_edit_composition()}</span>
        </button>
      {/if}
    </div>
    {#if open}
      <div class="contents" role="group" aria-label={route.name}>
        {@render outline(route.order)}
      </div>
    {/if}
  {:else}
    <p class="helper">{m.editor_compositions_hint()}</p>
  {/each}
</div>
<button class="new" onclick={() => edit()}>
  <Plus size={16} />{m.editor_new_composition()}
</button>

<ContextMenu
  bind:this={menu}
  label={target?.name ?? m.editor_submissions_tab()}
  items={[
    {
      label: m.gallery_duplicate(),
      icon: Copy,
      disabled: busy || !target,
      select: () => change(targetId, 'duplicate')
    },
    {
      label: m.editor_delete(),
      icon: Trash2,
      danger: true,
      disabled: busy || !target,
      select: () => (confirming = true)
    }
  ]}
/>
{#if confirming && target}
  <Dialog title={m.editor_delete_composition()} close={() => (confirming = false)} width={380}>
    <p class="confirm">{m.editor_confirm_delete_composition({ name: target.name })}</p>
    <div class="row end">
      <button data-focus onclick={() => (confirming = false)}>{m.editor_cancel()}</button>
      <button
        class="danger"
        disabled={busy}
        onclick={() => {
          confirming = false
          change(targetId, 'delete')
        }}
      >
        {m.editor_delete()}
      </button>
    </div>
  </Dialog>
{/if}

<style>
  .routes {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden auto;
    overscroll-behavior: contain;
    padding: 8px 0;
    scrollbar-width: thin;
  }
  .item {
    flex: none;
    position: relative;
    margin: 0 8px 4px;
    border-radius: 12px;
  }
  .contents {
    display: flex;
    flex-direction: column;
    min-height: min(140px, 40%);
    margin-bottom: 4px;
  }
  .contents > :global(.rail) {
    flex: 0 1 auto;
  }
  .selected {
    background: #e8f6ee;
    color: var(--green);
  }
  .route {
    display: grid;
    grid-template-columns: 14px minmax(0, 1fr);
    align-items: start;
    width: 100%;
    text-align: left;
    gap: 5px 4px;
    padding: 11px 7px;
    font-size: 13px;
  }
  .chevron {
    display: inline-flex;
    margin-top: 2px;
  }
  [aria-expanded='true'] .chevron {
    transform: rotate(90deg);
  }
  .selected .route:hover {
    background: transparent;
  }
  .name {
    white-space: normal;
    overflow-wrap: anywhere;
    font-weight: 640;
    line-height: 1.4;
  }
  .meta {
    grid-column: 2;
    color: #656570;
    font-size: 12px;
    font-weight: 450;
  }
  .edit {
    position: absolute;
    bottom: 4px;
    right: 5px;
    min-height: 28px;
    min-width: 28px;
    padding: 0 7px;
    gap: 4px;
    color: var(--green);
    font-size: 12px;
    border-radius: 7px;
  }
  .edit:not(:disabled):hover {
    background: #fff9;
  }
  .edit:not(:lang(ko)) span {
    display: none;
  }
  .helper {
    margin: 12px 16px;
    font-size: 13px;
  }
  .new {
    margin: 8px 10px 0;
    min-height: 39px;
    background: var(--subtle);
    white-space: normal;
    font-size: 13px;
  }
  .new:not(:disabled):hover {
    background: #ededf0;
  }
  .confirm {
    font-size: 15px;
    line-height: 1.55;
    overflow-wrap: anywhere;
    margin-bottom: 20px;
  }
  .danger,
  .danger:enabled:hover {
    background: #b42a31;
    color: white;
  }
</style>
