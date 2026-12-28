<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { Archive, ArchiveRestore } from '@lucide/svelte'
  import { archiveImpact, type ArchiveProject } from '../model/archive'
  let {
    project,
    pageId,
    archived = false,
    onconfirm
  }: {
    project: ArchiveProject
    pageId: string
    archived?: boolean
    onconfirm: (archived: boolean) => void | Promise<void>
  } = $props()
  let open = $state(false),
    busy = $state(false),
    error = $state('')
  let impact = $derived(archiveImpact(project, pageId))
  async function submit() {
    busy = true
    error = ''
    try {
      await onconfirm(!archived)
      open = false
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
</script>

<button
  class="icon archive"
  title={archived ? m.panel_restore_slide() : m.panel_archive_slide()}
  aria-label={archived ? m.panel_restore_slide() : m.panel_archive_slide()}
  onclick={() => (open = true)}
>
  {#if archived}<ArchiveRestore size={16} />{:else}<Archive size={16} />{/if}
</button>
{#if open}
  <div class="overlay">
    <div role="dialog" aria-modal="true" aria-labelledby="archive-title" class="dialog">
      <h2 id="archive-title">{archived ? m.panel_restore_question() : m.panel_archive_question()}</h2>
      {#if !archived}<p>{m.panel_archive_help()}</p>
        {#if impact.length}<p>
            {m.panel_archive_groups({ groups: impact.map((slideGroup) => slideGroup.name).join(', ') })}
          </p>{/if}{/if}
      {#if error}<p role="alert">{error}</p>{/if}
      <button disabled={busy} onclick={submit}>{archived ? m.panel_restore() : m.panel_archive()}</button><button
        disabled={busy}
        onclick={() => (open = false)}
      >
        {m.panel_cancel()}
      </button>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: #0008;
    display: grid;
    place-items: center;
    z-index: 50;
  }
  .dialog {
    background: white;
    color: #222;
    border-radius: 12px;
    padding: 24px;
    max-width: 440px;
  }
  .dialog button {
    margin: 4px;
  }
  .archive {
    color: var(--muted);
  }
</style>
