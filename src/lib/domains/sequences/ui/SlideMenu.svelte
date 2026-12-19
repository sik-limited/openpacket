<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { Copy, Minus, Plus, Trash2 } from '@lucide/svelte'
  import type { Project } from '../../../types'
  import Dialog from '../../../Dialog.svelte'
  import ContextMenu, { type MenuAction } from '../../../ui/ContextMenu.svelte'
  import type { MenuAnchor } from '../../../ui/context-trigger'

  let {
    project,
    copyId,
    toggle,
    erase,
    busy
  }: {
    project: Project
    copyId: (id: string) => void
    toggle: (id: string) => void
    erase: (ids: string[]) => void
    busy: boolean
  } = $props()
  let menu: ContextMenu
  let pageId = $state('')
  // selection: every slide a right click inside a multi-slide board selection acts on.
  type Options = { layout?: MenuAction; copyOnly?: boolean; selection?: string[] }
  let options = $state.raw<Options>({})
  let confirm = $state(false)
  // The slides the pending delete removes; one entry for a single slide.
  let targets = $state.raw<string[]>([])
  const card = $derived(project.pages.find((c) => c.id === pageId))
  const included = $derived(project.order.includes(pageId))
  const usesOf = (id: string) =>
    project.slideGroups.filter((g) => g.order.includes(id)).length +
    Number((project.baseOrder ?? project.order).includes(id))
  const uses = $derived(usesOf(pageId))
  const selection = $derived(
    options.selection && options.selection.length > 1 && options.selection.includes(pageId)
      ? options.selection
      : undefined
  )
  const exists = (id: string) => project.pages.some((c) => c.id === id)
  // Saved groups whose every slide is being deleted; the server deletes them too.
  const emptiedBy = (ids: string[]) => {
    const doomed = new Set(ids)
    return project.slideGroups.filter((g) => g.order.length && g.order.every((id) => doomed.has(id)))
  }
  const emptied = $derived(emptiedBy(targets))

  const edits = $derived([
    {
      label: included ? m.editor_remove_group() : m.editor_add_group(),
      icon: included ? Minus : Plus,
      disabled: busy || !card || (included && project.order.length === 1),
      select: () => toggle(pageId)
    },
    {
      label: selection ? m.editor_delete_slides({ count: selection.length }) : m.editor_delete_slide(),
      icon: Trash2,
      danger: true,
      disabled:
        busy || !(selection ?? [pageId]).every(exists) || project.pages.length <= (selection?.length ?? 1),
      select: () => request(selection ?? pageId)
    }
  ])

  export function open(anchor: MenuAnchor, id: string, next: Options = {}) {
    options = next
    pageId = id
    void menu.open(anchor)
  }
  export function request(ids: string | string[]) {
    const list = typeof ids === 'string' ? [ids] : ids
    if (busy || !list.length || project.pages.length <= list.length) return
    if (list.length === 1) pageId = list[0]
    targets = list
    // Ask first when a slide also leaves other groups or a group goes with it.
    if (list.some((id) => usesOf(id) > 1) || emptiedBy(list).length) confirm = true
    else erase(list)
  }
</script>

<ContextMenu
  bind:this={menu}
  label={m.editor_slide_actions()}
  items={[
    ...(options.layout ? [options.layout] : []),
    {
      label: m.editor_copy_slide_id(),
      icon: Copy,
      disabled: !card,
      select: () => copyId(pageId)
    },
    ...(options.copyOnly ? [] : edits)
  ]}
/>
{#if confirm && targets.length > 1 && targets.every(exists)}
  <Dialog
    title={m.editor_delete_slides({ count: targets.length })}
    close={() => (confirm = false)}
    width={380}
  >
    <p>
      {m.editor_confirm_delete_slides({
        count: targets.length,
        shared: targets.filter((id) => usesOf(id) > 1).length
      })}
    </p>
    {@render actions()}
  </Dialog>
{:else if confirm && targets.length === 1 && card}
  <Dialog title={m.editor_delete_slide()} close={() => (confirm = false)} width={380}>
    <p>{m.editor_confirm_delete({ title: card.title, count: uses })}</p>
    {@render actions()}
  </Dialog>
{/if}
{#snippet actions()}
  {#if emptied.length}
    <p>{m.editor_confirm_delete_groups({ names: emptied.map((g) => g.name).join(', ') })}</p>
  {/if}
  <div class="row end">
    <button data-focus onclick={() => (confirm = false)}>{m.editor_cancel()}</button>
    <button
      class="danger"
      disabled={busy}
      onclick={() => {
        confirm = false
        erase(targets)
      }}
    >
      {m.editor_delete()}
    </button>
  </div>
{/snippet}

<style>
  p {
    font-size: 15px;
    line-height: 1.55;
    overflow-wrap: anywhere;
    margin-bottom: 20px;
    &:lang(ko) {
      word-break: keep-all;
    }
  }
  .danger,
  .danger:enabled:hover {
    background: #b42a31;
    color: white;
  }
</style>
