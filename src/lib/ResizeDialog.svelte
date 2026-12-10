<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { untrack } from 'svelte'
  import Dialog from './Dialog.svelte'
  import PageSizePicker from './PageSizePicker.svelte'
  import { formatSize, pageSizeOf, sameSize, type PageSize } from './page-format'
  import type { Project } from './types'

  let {
    project,
    pageId,
    selectedIds,
    close,
    resize
  }: {
    project: Project
    pageId: string
    selectedIds: string[]
    close: () => void
    resize: (pageSize: PageSize | null, pageIds: string[] | undefined, revision: number) => Promise<unknown>
  } = $props()

  const initial = untrack(() => project)
  const current = untrack(() => pageId)
  const selection = untrack(() => selectedIds.slice())
  const base = pageSizeOf(initial)
  const overrides = initial.pages.filter((page) => page.pageSize).length
  let scope = $state<'all' | 'current' | 'selection'>('all')
  const ids = $derived(scope === 'all' ? undefined : scope === 'current' ? [current] : selection)
  const pages = $derived.by(() => {
    if (!ids) return initial.pages
    const target = new Set(ids)
    return initial.pages.filter((page) => target.has(page.id))
  })
  let size = $state({ ...base })
  let inherit = $state(false)
  let busy = $state(false)
  let error = $state('')
  const stale = $derived(initial.revision !== project.revision)
  const unchanged = $derived(
    scope === 'all'
      ? !overrides && sameSize(size, base)
      : pages.every((page) => (inherit ? !page.pageSize : sameSize(pageSizeOf(initial, page), size)))
  )
  function changeScope(next: typeof scope) {
    scope = next
    inherit = false
    size = { ...(next === 'all' ? base : pageSizeOf(initial, pages[0])) }
    error = ''
  }
  async function apply(event: SubmitEvent) {
    event.preventDefault()
    if (busy || stale || unchanged) return
    busy = true
    try {
      await resize(inherit ? null : size, ids, initial.revision)
      close()
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
</script>

<Dialog title={m.size_title()} {close}>
  <form class="stack" onsubmit={apply}>
    <label>
      {m.size_scope()}
      <select data-focus value={scope} onchange={(e) => changeScope(e.currentTarget.value as typeof scope)}>
        <option value="all">{m.size_all()}</option>
        <option value="current">{m.gallery_current_slide()}</option>
        {#if selection.length > 1 || (selection.length === 1 && selection[0] !== current)}
          <option value="selection">{m.size_selection({ count: selection.length })}</option>
        {/if}
      </select>
    </label>
    {#if ids}
      <label class="inherit">
        <input type="checkbox" bind:checked={inherit} />
        <span>{m.size_inherit()} · {formatSize(base)}</span>
      </label>
    {/if}
    {#if !inherit}
      {#key scope}<PageSizePicker label={m.size_preset()} bind:size />{/key}
    {/if}
    {#if scope === 'all' && overrides}
      <p class="warning">{m.size_reset_note({ count: overrides })}</p>
    {/if}
    <p class="helper">{m.size_note()}</p>
    {#if stale || error}<p role="alert">{stale ? m.editor_project_changed() : error}</p>{/if}
    <div class="row end">
      <button type="button" onclick={close}>{m.gallery_cancel()}</button>
      <button class="primary" disabled={stale || busy || unchanged}>{m.size_apply()}</button>
    </div>
  </form>
</Dialog>

<style>
  .inherit {
    display: flex;
    align-items: center;
    font-size: 13px;
    font-weight: 500;
  }
  .inherit input {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  .warning {
    color: #864d0d;
    font-size: 13px;
  }
  .helper {
    font-size: 13px;
  }
</style>
