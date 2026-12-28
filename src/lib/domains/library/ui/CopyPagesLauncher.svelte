<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { onMount } from 'svelte'
  import { api } from '../../../client'
  import type { Project, Summary } from '../../../types'
  import CopyPagesPanel from './CopyPagesPanel.svelte'

  let { target, onCopied }: { target: Project; onCopied: (project: Project) => void } = $props()
  let options = $state<Summary[]>([])
  let source = $state.raw<Project>()
  let sourceId = $state('')
  let revision = $state<number>()
  let error = $state('')
  let busy = $state(true)

  onMount(async () => {
    try {
      options = (await api<Summary[]>('list_projects')).filter((item) => item.id !== target.id)
    } catch (e) {
      error = e instanceof Error ? e.message : m.panel_project_list_error()
    } finally {
      busy = false
    }
  })

  async function load(id: string, version?: number) {
    sourceId = id
    source = undefined
    error = ''
    if (!id) return
    busy = true
    try {
      source = await api<Project>('get_project', { projectId: id, atRevision: version })
      revision = version
    } catch (e) {
      error = e instanceof Error ? e.message : m.panel_project_load_error()
    } finally {
      busy = false
    }
  }
</script>

{#if options.length}
  <label>
    {m.panel_source_project()}
    <select value={sourceId} disabled={busy} onchange={(e) => load(e.currentTarget.value)}>
      <option value="">{m.panel_select()}</option>
      {#each options as item (item.id)}<option value={item.id}>{item.title}</option>{/each}
    </select>
  </label>
  {#if sourceId}
    <details>
      <summary>{m.panel_load_previous()}</summary>
      <form
        onsubmit={(e) => {
          e.preventDefault()
          if (revision) void load(sourceId, revision)
        }}
      >
        <input
          type="number"
          aria-label={m.panel_version_number()}
          placeholder={m.panel_version_number()}
          min="1"
          step="1"
          bind:value={revision}
          required
        />
        <button disabled={busy || !revision}>{m.panel_open()}</button>
        <button type="button" disabled={busy} onclick={() => load(sourceId)}>{m.panel_latest()}</button>
      </form>
    </details>
  {/if}
{:else if !busy && !error}
  <p>{m.panel_no_other_project()}</p>
{/if}
{#if busy}<p role="status">{m.panel_loading()}</p>{/if}
{#if error}<p role="alert">{error}</p>{/if}
{#if source}
  <div>{m.panel_source_version({ version: source.revision, count: source.pages.length })}</div>
  {#key source}<CopyPagesPanel {target} sources={[source]} {onCopied} />{/key}
{/if}

<style>
  form {
    display: flex;
    gap: 4px;
    align-items: center;
    margin-top: 8px;
  }
  button {
    padding-inline: 6px;
    font-size: 13px;
  }
  summary {
    cursor: pointer;
    color: var(--muted);
  }
  select,
  input {
    max-width: 100%;
    min-width: 0;
  }
</style>
