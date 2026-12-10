<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { Minus, Plus, Trash2 } from '@lucide/svelte'
  import type { Project } from '../../../types'
  import Dialog from '../../../Dialog.svelte'
  import ContextMenu from '../../../ui/ContextMenu.svelte'
  import type { MenuAnchor } from '../../../ui/context-trigger'

  let {
    project,
    toggle,
    erase,
    busy
  }: {
    project: Project
    toggle: (id: string) => void
    erase: (id: string) => void
    busy: boolean
  } = $props()
  let menu: ContextMenu
  let pageId = $state('')
  let confirm = $state(false)
  const card = $derived(project.pages.find((c) => c.id === pageId))
  const included = $derived(project.order.includes(pageId))
  const uses = $derived(
    project.slideGroups.filter((g) => g.order.includes(pageId)).length +
      Number((project.baseOrder ?? project.order).includes(pageId))
  )

  export function open(anchor: MenuAnchor, id: string) {
    if (busy) return
    pageId = id
    void menu.open(anchor)
  }
  export function request(id: string) {
    if (busy || project.pages.length <= 1) return
    pageId = id
    if (uses > 1) confirm = true
    else erase(id)
  }
</script>

<ContextMenu
  bind:this={menu}
  label={m.editor_slide_actions()}
  items={[
    {
      label: included ? m.editor_remove_group() : m.editor_add_group(),
      icon: included ? Minus : Plus,
      disabled: busy || !card || (included && project.order.length === 1),
      select: () => toggle(pageId)
    },
    {
      label: m.editor_delete_slide(),
      icon: Trash2,
      danger: true,
      disabled: busy || !card || project.pages.length <= 1,
      select: () => request(pageId)
    }
  ]}
/>
{#if confirm && card}
  <Dialog title={m.editor_delete_slide()} close={() => (confirm = false)} width={380}>
    <p>{m.editor_confirm_delete({ title: card.title, count: uses })}</p>
    <div class="row end">
      <button data-focus onclick={() => (confirm = false)}>{m.editor_cancel()}</button>
      <button
        class="danger"
        disabled={busy}
        onclick={() => {
          confirm = false
          erase(pageId)
        }}
      >
        {m.editor_delete()}
      </button>
    </div>
  </Dialog>
{/if}

<style>
  p {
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
