<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import { onMount } from 'svelte'
  import { api, downloadFile } from '../../../client'
  import { saveDownload } from '../download'

  let {
    projectId,
    createGroup
  }: {
    projectId: string
    createGroup: (submissionId: string, name: string) => Promise<void>
  } = $props()
  type Item = { id: string; created: number; format: string; company: string; role: string; posting: string }
  let items = $state.raw<Item[]>([])
  let error = $state('')
  let creating = $state('')
  let name = $state('')
  let busy = $state(false)
  let downloading = $state(false)
  let success = $state('')

  onMount(() => {
    const controller = new AbortController()
    api<Item[]>('list_submissions', { projectId }, false, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) items = data
      })
      .catch((e) => {
        if (!controller.signal.aborted) error = e.message
      })
    return () => controller.abort()
  })

  async function download(item: Item) {
    if (downloading) return
    downloading = true
    error = ''
    try {
      const { fileId } = await api<{ fileId: string }>('get_submission', { id: item.id, download: true })
      saveDownload(await downloadFile(fileId), `submission.${item.format}`)
    } catch (e) {
      error = e instanceof Error ? e.message : m.app_submission_load_failed()
    } finally {
      downloading = false
    }
  }

  async function create(event: SubmitEvent) {
    event.preventDefault()
    if (busy || !name.trim()) return
    busy = true
    error = ''
    try {
      await createGroup(creating, name.trim())
      creating = ''
      success = m.gallery_group_created()
    } catch (e) {
      error = e instanceof Error ? e.message : m.gallery_group_error()
    } finally {
      busy = false
    }
  }
</script>

{#if error}<p role="alert">{error}</p>{/if}
{#if items.length}
  <details>
    <summary>{m.gallery_submissions({ count: items.length })}</summary>
    {#if success}<p role="status">{success}</p>{/if}
    {#each items as item (item.id)}
      {@const title = [item.company, item.role].filter(Boolean).join(' · ') || m.gallery_submission()}
      <article>
        <strong>{title}</strong>
        <div class="row">
          <span class="muted">{new Date(item.created).toLocaleDateString(getLocale())}</span>
          <button type="button" class="download" disabled={downloading} onclick={() => download(item)}>
            {m.gallery_download_format({ format: item.format.toUpperCase() })}
          </button>
          <button
            disabled={busy}
            onclick={() => {
              creating = item.id
              name = m.gallery_editable_title({ title }).slice(0, 140)
              success = ''
            }}
          >
            {m.gallery_copy_to_group()}
          </button>
        </div>
        {#if item.posting}<details>
            <summary>{m.gallery_view_posting()}</summary>
            <p>{item.posting}</p>
          </details>{/if}
        {#if creating === item.id}
          <form onsubmit={create}>
            <input
              aria-label={m.gallery_new_group_name()}
              bind:value={name}
              maxlength="140"
              required
              disabled={busy}
            />
            <button type="button" disabled={busy} onclick={() => (creating = '')}>
              {m.gallery_cancel()}
            </button>
            <button disabled={busy || !name.trim()}>{m.gallery_create()}</button>
          </form>
        {/if}
      </article>
    {/each}
  </details>
{/if}

<style>
  details {
    font-size: 14px;
  }
  summary {
    cursor: pointer;
    padding-block: 6px;
  }
  article {
    margin-top: 14px;
    overflow-wrap: anywhere;
  }
  .row {
    flex-wrap: wrap;
    font-size: 13px;
    gap: 10px;
  }
  .download {
    color: var(--accent);
  }
  p {
    white-space: pre-wrap;
    line-height: 1.55;
  }
  form {
    display: flex;
    gap: 4px;
  }
  button {
    font-size: 13px;
    padding-inline: 6px;
  }
</style>
