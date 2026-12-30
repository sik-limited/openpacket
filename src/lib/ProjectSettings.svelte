<script lang="ts">
  import MemorySettings from './domains/knowledge/ui/MemorySettings.svelte'
  import { BookOpen, FileText, Scaling } from '@lucide/svelte'
  import { untrack } from 'svelte'
  import { m } from '#lib/paraglide/messages.js'
  import ArtboardSettings from './ArtboardSettings.svelte'
  import Dialog from './Dialog.svelte'
  import type { Name } from './tools'
  import type { Project } from './types'

  let {
    project, pageId, selectedIds, close, write
  }: {
    project: Project
    pageId: string
    selectedIds: string[]
    close: () => void
    write: (name: Name, args: Record<string, unknown>, revision?: number) => Promise<Project>
  } = $props()

  const sections = [
    { id: 'general', label: m.editor_settings_general(), icon: FileText },
    { id: 'artboard', label: m.size_title(), icon: Scaling },
    { id: 'memory', label: m.memory_title(), icon: BookOpen }
  ] as const
  const panelId = $props.id()
  let section = $state<(typeof sections)[number]['id']>('general')
  let nameBase = $state(untrack(() => project.title))
  let name = $state(untrack(() => project.title))
  let error = $state(''), saved = $state(false), busy = $state(false)

  function choose(next: typeof section) {
    if (busy || next === section) return
    section = next
    error = ''
    saved = false
  }

  async function saveName(event: SubmitEvent) {
    event.preventDefault()
    const title = name.trim()
    if (busy || !title || nameBase !== project.title || title === project.title) return
    busy = true
    error = ''
    saved = false
    try {
      const next = await write('rename_project', { title }, project.revision)
      name = nameBase = next.title
      saved = true
    } catch (issue) {
      error = (issue as Error).message
    } finally {
      busy = false
    }
  }

  $effect(() => {
    if (name === nameBase && nameBase !== project.title) name = nameBase = project.title
  })
</script>

<Dialog title={m.editor_project_settings()} {close} width={765} height={560}>
  <div class="settings-layout">
    <nav aria-label={m.editor_project_settings()}>
      {#each sections as item (item.id)}
        <button type="button" data-focus={item.id === 'general' ? '' : undefined} aria-pressed={section === item.id}
          aria-controls={panelId} onclick={() => choose(item.id)}>
          <item.icon size={17} />
          <span>{item.label}</span>
        </button>
      {/each}
    </nav>
    <section id={panelId} aria-labelledby={`${panelId}-heading`} class="settings-content">
      <h3 id={`${panelId}-heading`}>{sections.find((item) => item.id === section)?.label}</h3>
      {#if section === 'general'}
        <form class="stack" onsubmit={saveName}>
          <label>{m.gallery_project_name()}<input bind:value={name} required pattern={'.*\\S.*'} maxlength="140" /></label>
          <div class="row end">
            {#if nameBase !== project.title}
              <button type="button" onclick={() => (name = nameBase = project.title)}>{m.editor_settings_reload_name()}</button>
            {/if}
            <button class="primary" disabled={busy || name.trim() === project.title || nameBase !== project.title}>
              {m.gallery_save()}
            </button>
          </div>
          {#if nameBase !== project.title}<p role="alert">{m.editor_project_changed()}</p>{/if}
        </form>
      {:else if section === 'memory'}
        {#key project.id}<MemorySettings {project} />{/key}
      {:else}
        <ArtboardSettings {project} {pageId} {selectedIds} {close}
          resize={(pageSize, pageIds, revision) => write('set_page_size', { pageSize, pageIds }, revision)} />
      {/if}
      {#if error}<p class="settings-error" role="alert">{error}</p>{/if}
      {#if saved}<p class="helper" role="status">{m.editor_saved()}</p>{/if}
    </section>
  </div>
</Dialog>

<style>
  .settings-layout {
    display: grid;
    grid-template-columns: minmax(150px, 1fr) minmax(0, 2.8fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 24px;
    min-block-size: 0;
  }
  nav {
    display: grid;
    align-content: start;
    overflow: auto;
    gap: 4px;
    padding: 4px 12px 4px 4px;
    border-inline-end: 1px solid #e5e5e9;
  }
  nav button {
    min-inline-size: 0;
    min-block-size: 40px;
    justify-content: flex-start;
    text-align: start;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  nav button[aria-pressed='true'] {
    background: #e8f3ed;
    color: #145937;
    font-weight: 650;
  }
  .settings-content {
    display: grid;
    align-content: start;
    gap: 18px;
    min-inline-size: 0;
    min-block-size: 0;
    overflow: auto;
    padding: 4px;
    overflow-wrap: anywhere;
  }
  .settings-content > h3 { font-size: 17px; }
  .settings-error { color: #a13220; }
  @media (max-width: 560px) {
    .settings-layout {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      gap: 12px;
    }
    nav {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      border-inline-end: 0;
      border-block-end: 1px solid #e5e5e9;
      padding: 4px 4px 8px;
    }
    nav button { padding-inline: 8px; }
  }
  @media (max-width: 380px) {
    nav :global(.lucide) { display: none; }
  }
</style>
