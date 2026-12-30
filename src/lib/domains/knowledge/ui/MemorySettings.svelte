<script lang="ts">
  import { onMount } from 'svelte'
  import { m } from '#lib/paraglide/messages.js'
  import { api } from '../../../client'
  import type { Project } from '../../../types'
  import type { MemoryChange, MemoryView } from '../../../commands/authoring-memory'

  let { project }: { project: Project } = $props()
  let view = $state<MemoryView>()
  let busy = $state(false),
    error = $state(''),
    key = $state(''),
    text = $state('')
  const labels = $derived<Record<string, string>>({
    'title-length': m.editor_title(),
    'body-length': m.panel_body(),
    shorter: m.memory_shorter(),
    longer: m.memory_longer()
  })

  async function read() {
    busy = true
    error = ''
    try {
      view = await api<MemoryView>('get_authoring_memory', { projectId: project.id })
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
  onMount(() => {
    void read()
  })

  async function change(change: MemoryChange) {
    if (!view || busy) return
    busy = true
    error = ''
    try {
      view = await api<MemoryView>('update_authoring_memory', {
        projectId: project.id,
        expectedRevision: project.revision,
        expectedMemoryVersion: view.version,
        change
      })
      if (change.action === 'remember') {
        key = ''
        text = ''
      }
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
</script>

{#if error}
  <p role="alert">{error}</p>
  <button onclick={read} disabled={busy}>{m.memory_reload()}</button>
{/if}
{#if view}
  <label class="toggle">
    <input
      type="checkbox"
      checked={view.enabled}
      disabled={busy}
      onchange={(e) => {
        const enabled = e.currentTarget.checked
        e.currentTarget.checked = !enabled
        void change({ action: 'enable', enabled })
      }}
    />
    {m.memory_enabled()}
  </label>
  <p>{m.memory_help()}</p>
  <form
    onsubmit={(e) => {
      e.preventDefault()
      void change({ action: 'remember', feedback: { key, text, scope: 'project' } })
    }}
  >
    <label>{m.memory_topic()}<input required maxlength="64" bind:value={key} /></label>
    <label>{m.memory_rule()}<textarea required maxlength="400" rows="2" bind:value={text}></textarea></label>
    <button class="primary" disabled={busy || !key.trim() || !text.trim()}>{m.gallery_save()}</button>
  </form>
  {#each view.feedback as item (item.id)}
    <div class="rule">
      <div>
        <strong>{item.key}</strong>
        {#if item.pageId}<small>
            · {project.pages.find((p) => p.id === item.pageId)?.title ?? m.editor_slide_deleted()}
          </small>{/if}
        <p>{item.text}</p>
      </div>
      <button
        disabled={busy}
        aria-label={m.gallery_delete_item({ name: item.key })}
        onclick={() => change({ action: 'forget', id: item.id })}
      >
        {m.editor_delete()}
      </button>
    </div>
  {/each}
  <div class="rule">
    <strong>{m.memory_learned({ count: view.observedPages })}</strong>
    <button
      disabled={busy || !view.version}
      onclick={() => {
        if (confirm(m.memory_reset_confirm())) void change({ action: 'reset_learning' })
      }}
    >
      {m.memory_reset()}
    </button>
  </div>
  {#each view.learned as item}
    <p>
      {labels[item.feature] ?? item.feature} · {labels[item.value] ?? item.value} ({item.support}/{item.samples})
    </p>
  {/each}
{/if}

<style>
  label,
  form {
    display: grid;
    gap: 6px;
    font-size: 13px;
  }
  form {
    gap: 12px;
  }
  form button {
    justify-self: end;
  }
  .toggle,
  .rule {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .rule {
    justify-content: space-between;
    border-top: 1px solid #e5e5e9;
    padding-top: 14px;
    font-size: 14px;
  }
  .rule button {
    flex-shrink: 0;
  }
  p,
  small {
    color: #5d6268;
    line-height: 1.5;
    font-size: 13px;
  }
  textarea {
    resize: vertical;
  }
  textarea,
  input:not([type='checkbox']) {
    padding: 9px;
    background: #f6f6f8;
    min-width: 0;
    font-size: 14px;
  }
  input[type='checkbox'] {
    width: 16px;
    height: 16px;
    accent-color: #145937;
  }
  p[role='alert'] {
    color: #a13220;
  }
</style>
