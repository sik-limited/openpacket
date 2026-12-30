<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import { onMount, untrack, tick } from 'svelte'
  import { page } from '$app/state'
  import { goto } from '$app/navigation'
  import { Plus, Search, Ellipsis, ChevronDown, X, Pencil, Trash2, Copy } from '@lucide/svelte'
  import Dialog from '#lib/Dialog.svelte'
  import FileImportDialog from '#lib/FileImportDialog.svelte'
  import PageSizePicker from '#lib/PageSizePicker.svelte'
  import { defaultPageSize } from '#lib/page-format.ts'
  import { workspacePageUrl } from '#lib/workspace-url.ts'
  import {
    api, projectApi, connect, listProjectDeletions, removeSample, restoreProjectDeletion,
    scheduleProjectDeletion, thumb, uploadFile, withWorkspaceSession
  } from '#lib/client.ts'
  import type { Summary, ProjectType, ScheduledProject } from '#lib/types.ts'
  import WorkspacePicker from './WorkspacePicker.svelte'
  let { data } = $props()
  let items = $state.raw<Summary[]>(untrack(() => data.items))
  let deletions = $state.raw<ScheduledProject[]>(untrack(() => data.deletions))
  let query = $state(''),
    showSearch = $state(false),
    sort = $state<'updated' | 'name'>('updated'),
    modal = $state(false),
    title = $state(''),
    error = $state(''),
    busy = $state(false)
  let editing = $state<Summary>()
  let type = $state<ProjectType>('portfolio')
  let pageSize = $state({ ...defaultPageSize() })
  function setType(next: ProjectType) {
    type = next
    pageSize = { ...defaultPageSize(next) }
  }
  let filter = $state<ProjectType | 'all' | 'scheduled'>('all')
  const typeLabels = { portfolio: m.gallery_type_portfolio(), resume: m.gallery_type_resume() }
  const countFormat = new Intl.NumberFormat(getLocale())
  let search = $state<HTMLInputElement>()
  let more = $state<HTMLElement>()
  let moreButton = $state<HTMLButtonElement>()
  let showBackupImport = $state(false)
  let restoredBackup = $state<{ projectId: string; missing: { path: string }[] }>()
  let projectToRemove = $state<Summary>()
  let removeError = $state('')
  let removing = $state(false)
  let restoring = $state<string>()
  let restoreError = $state('')
  let allFilter = $state<HTMLButtonElement>()
  let scheduledFilter = $state<HTMLButtonElement>()
  let createButton = $state<HTMLButtonElement>()
  let galleryRefresh = 0
  function confirmRemove(item: Summary) {
    removeError = ''
    projectToRemove = item
  }
  async function deleteProject(event: SubmitEvent) {
    event.preventDefault()
    const item = projectToRemove
    if (!item || removing) return
    removing = true
    removeError = ''
    try {
      if (item.sample) await withWorkspaceSession(() => removeSample(item.id, item.revision))
      else {
        const deletion = await withWorkspaceSession(() => scheduleProjectDeletion(item.id, item.revision))
        deletions = [...deletions.filter(({ id }) => id !== item.id), deletion]
        restoreError = ''
        filter = 'scheduled'
        query = ''
      }
      galleryRefresh++
      items = items.filter((project) => project.id !== item.id)
      projectToRemove = undefined
      await tick()
      if (item.sample) createButton?.focus()
      else scheduledFilter?.focus()
    } catch (e) {
      removeError = (e as Error).message
    } finally {
      removing = false
    }
  }
  async function restoreProject(item: ScheduledProject) {
    if (restoring) return
    restoring = item.id
    restoreError = ''
    try {
      const project = await withWorkspaceSession(() => restoreProjectDeletion(item.id, item.revision))
      galleryRefresh++
      deletions = deletions.filter(({ id }) => id !== item.id)
      items = [...items.filter(({ id }) => id !== item.id), project]
      if (filter === 'scheduled') {
        if (deletions.length) {
          await tick()
          scheduledFilter?.focus()
        } else {
          filter = 'all'
          query = ''
          await tick()
          document.getElementById('project-' + project.id)?.focus()
        }
      }
    } catch (cause) {
      restoreError = (cause as Error).message
    } finally {
      restoring = undefined
    }
  }
  function closeBackupImport() {
    showBackupImport = false
    void tick().then(() => moreButton?.focus())
  }
  async function restoreBackup(file: File) {
    restoredBackup = undefined
    const fileId = await uploadFile(file)
    const result = await api<{ projectId: string; missingExternalReferences?: { path: string }[] }>(
      'restore_backup',
      { fileId }
    )
    if (result.missingExternalReferences?.length) {
      restoredBackup = { projectId: result.projectId, missing: result.missingExternalReferences }
      items = await api('list_projects')
    } else await goto(workspacePageUrl('/p/' + result.projectId, page.url))
  }
  let results = $derived(
    items
      .filter((i) => (filter === 'all' || filter === i.type) && i.title.toLowerCase().includes(query.toLowerCase().trim()))
      .sort((a, b) => (sort === 'name' ? a.title.localeCompare(b.title, getLocale()) : b.updated - a.updated))
  )
  const counts = $derived(items.reduce<Record<ProjectType, number>>((totals, item) => {
    totals[item.type]++
    return totals
  }, { portfolio: 0, resume: 0 }))
  const showScheduled = $derived(data.canManageProjects && deletions.length > 0)
  const scheduled = $derived(deletions.filter((item) => item.title.toLowerCase().includes(query.toLowerCase().trim())))
  async function refreshGallery() {
    const request = ++galleryRefresh
    try {
      const [projects, pending] = await Promise.all([
        api<Summary[]>('list_projects'),
        data.canManageProjects ? withWorkspaceSession(listProjectDeletions) : Promise.resolve([])
      ])
      if (request !== galleryRefresh) return
      items = projects
      deletions = pending
      if (filter === 'scheduled' && !showScheduled) {
        const focused = document.activeElement
        const restoreFocus = focused === scheduledFilter || focused?.closest('.deletion-list')
        filter = 'all'
        query = ''
        if (restoreFocus) {
          await tick()
          allFilter?.focus()
        }
      }
    } catch {
      // A reconnect or the next project change will refresh the gallery again.
    }
  }
  onMount(() => connect('', refreshGallery))
  function show(item?: Summary) {
    editing = item
    setType(item?.type ?? (filter === 'resume' ? 'resume' : 'portfolio'))
    title = item?.title ?? ''
    error = ''
    modal = true
  }
  let duplicating = $state<string>()
  let duplicateError = $state('')
  async function duplicate(item: Summary) {
    if (duplicating) return
    duplicating = item.id
    duplicateError = ''
    try {
      await api('duplicate_project', { projectId: item.id })
      items = await api('list_projects')
    } catch (cause) {
      duplicateError = (cause as Error).message
    } finally {
      duplicating = undefined
    }
  }
  async function save(e: SubmitEvent) {
    e.preventDefault()
    if (!title.trim() || busy) return
    busy = true
    try {
      if (editing) {
        await api('rename_project', { projectId: editing.id, expectedRevision: editing.revision, title })
        items = await api('list_projects')
        modal = false
      } else {
        const p = await projectApi('create_project', { title, type, pageSize })
        await goto(workspacePageUrl('/p/' + p.id, page.url))
      }
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
  function date(time: number) {
    return new Date(time).toLocaleDateString(getLocale(), {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
  }
  function deletionDate(time: number) {
    return new Intl.DateTimeFormat(getLocale(), {
      timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short'
    }).format(time)
  }
  const plurals = new Intl.PluralRules(getLocale())
  function slideCount(count: number) {
    return plurals.select(count) === 'one' ? m.gallery_one_slide({ count }) : m.gallery_slides({ count })
  }
</script>

<svelte:head><title>{m.gallery_brand()}</title></svelte:head>
<div class="gallery gallery-frame">
  <header class="row">
    <a class="brand" href={workspacePageUrl('/', page.url)} translate="no">
      <img src="/openpacket-wordmark-compact.svg" alt="OpenPacket" width="1244" height="375" />
    </a>
    <div class="row header-actions">
      {#if data.workspace.name}
        <div class="workspace-area">
          <WorkspacePicker current={data.workspace} options={data.workspaces} />
        </div>
      {/if}
      <button
        class="icon more-tools"
        bind:this={moreButton}
        popovertarget="gallery-tools"
        aria-label={m.gallery_more()}
        title={m.gallery_more()}
      >
        <Ellipsis size={19} />
      </button>
      <div bind:this={more} id="gallery-tools" popover="auto">
        <a class="btn" href={workspacePageUrl('/skills', page.url)}>{m.gallery_skills()}</a>
        <button
          aria-haspopup="dialog"
          onclick={() => {
            more?.hidePopover()
            showBackupImport = true
          }}
        >
          {m.gallery_restore_backup()}
        </button>
      </div>
    </div>
  </header>
  <main>
    {#if restoredBackup}<div role="status">
        <p>{m.gallery_missing_files({ count: restoredBackup.missing.length })}</p>
        <ul>
          {#each restoredBackup.missing as item}<li>{item.path}</li>{/each}
        </ul>
        <a href={workspacePageUrl('/p/' + restoredBackup.projectId, page.url)}>{m.gallery_open_restored()}</a>
      </div>{/if}
    <div class="row tools">
      <h1>
        {m.gallery_all_projects()}
        <sup class="project-count">{countFormat.format(filter === 'scheduled' ? scheduled.length : results.length)}</sup>
      </h1>
      <div class="row project-tools">
        {#if (filter === 'scheduled' ? deletions.length : items.length) > 1 || showSearch}
          {#if showSearch}<div class="row search">
              <input
                placeholder={m.gallery_search_projects()}
                aria-label={m.gallery_search_projects()}
                bind:this={search}
                bind:value={query}
                onkeydown={(e) => {
                  if (e.key === 'Escape') {
                    showSearch = false
                    query = ''
                  }
                }}
              /><button
                class="icon"
                aria-label={m.gallery_close_search()}
                onclick={() => {
                  query = ''
                  showSearch = false
                }}
              >
                <X size={17} />
              </button>
            </div>
          {:else}<button
              class="icon"
              aria-label={m.gallery_search()}
              onclick={async () => {
                showSearch = true
                await tick()
                search?.focus()
              }}
            >
              <Search size={19} />
            </button>{/if}
        {/if}
        {#if filter !== 'scheduled' && results.length > 1}
          <div class="sort">
            <select aria-label={m.gallery_sort()} bind:value={sort}>
              <option value="updated">{m.gallery_recent()}</option>
              <option value="name">{m.gallery_by_name()}</option>
            </select><ChevronDown size={14} />
          </div>
        {/if}
        <button class="primary create-project" bind:this={createButton} onclick={() => show()}>
          <Plus size={17} />{m.gallery_new_project()}
        </button>
      </div>
    </div>
    <div class="project-filters" role="group" aria-label={m.gallery_project_filters()}>
      <button type="button" bind:this={allFilter} aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}>{m.gallery_filter_all()}</button>
      <button type="button" aria-pressed={filter === 'portfolio'} onclick={() => (filter = 'portfolio')}>
        <span>{m.gallery_portfolios()} <sup class="project-count">{countFormat.format(counts.portfolio)}</sup></span>
      </button>
      <button type="button" aria-pressed={filter === 'resume'} onclick={() => (filter = 'resume')}>
        <span>{m.gallery_resumes()} <sup class="project-count">{countFormat.format(counts.resume)}</sup></span>
      </button>
      {#if showScheduled}
        <button
          type="button"
          bind:this={scheduledFilter}
          aria-pressed={filter === 'scheduled'}
          onclick={() => (filter = 'scheduled')}
        >
          <span>{m.gallery_scheduled_deletions()} <sup class="project-count">{countFormat.format(deletions.length)}</sup></span>
        </button>
      {/if}
    </div>
    {#if filter === 'scheduled'}
      {#if restoreError}<p class="deletion-error" role="alert">{restoreError}</p>{/if}
      <div class="deletion-list">
        {#each scheduled as item (item.id)}
          <article class="row deletion">
            <div>
              <h3>{item.title}</h3>
              <p class="helper">{m.gallery_project_delete_at({ date: deletionDate(item.deleteAt) })}</p>
            </div>
            <button
              type="button"
              aria-label={m.gallery_restore_project_item({ name: item.title })}
              aria-disabled={!!restoring}
              onclick={() => restoreProject(item)}
            >{m.gallery_restore_project()}</button>
          </article>
        {:else}<p class="helper">{query ? m.gallery_no_results() : m.gallery_no_scheduled_deletions()}</p>{/each}
      </div>
    {:else}
      {#if duplicateError}<p class="deletion-error" role="alert">{duplicateError}</p>{/if}
      <div class="cards">
        {#each results as item (item.id)}
          <article class:removable={data.canManageProjects}>
            <a id={'project-' + item.id} href={workspacePageUrl('/p/' + item.id, page.url)}>
              <div class="art">
                <img
                  src={thumb(item.cover, { projectId: item.id, revision: item.revision, workspaceId: data.workspace.id })}
                  alt=""
                  loading="lazy"
                />
              </div>
              <div class="caption">
                <h3 class="single">{item.title}</h3>
                <div class="meta">
                  {#if item.sample}<span>{m.gallery_sample()}</span><b aria-hidden="true">·</b>{/if}
                  {item.type === 'resume' ? typeLabels.resume : slideCount(item.count)} <b>·</b> {date(item.updated)}
                </div>
              </div>
            </a>
            <div class="card-actions">
              <button
                class="icon"
                title={m.gallery_rename()}
                aria-label={m.gallery_rename_item({ name: item.title })}
                onclick={() => show(item)}
              >
                <Pencil size={15} />
              </button>
              <button
                class="icon"
                title={m.gallery_duplicate()}
                aria-label={m.gallery_duplicate_item({ name: item.title })}
                disabled={!!duplicating}
                aria-busy={duplicating === item.id}
                onclick={() => duplicate(item)}
              >
                <Copy size={15} aria-hidden="true" />
              </button>
              {#if data.canManageProjects}
                <button
                  class="icon"
                  title={item.sample ? m.gallery_delete_sample() : m.gallery_schedule_delete()}
                  aria-label={item.sample ? m.gallery_delete_sample_item({ name: item.title }) : m.gallery_delete_item({ name: item.title })}
                  aria-haspopup="dialog"
                  onclick={() => confirmRemove(item)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              {/if}
            </div>
          </article>
        {:else}<p class="helper">
            {query || filter !== 'all' ? m.gallery_no_results() : m.gallery_get_started()}
          </p>{/each}
      </div>
    {/if}
  </main>
</div>
{#if showBackupImport}
  <FileImportDialog
    title={m.gallery_restore_backup()}
    accept=".opbackup,.json,application/json,application/octet-stream"
    formats=".opbackup, .json"
    close={closeBackupImport}
    onFile={restoreBackup}
  />
{/if}
{#if modal}<Dialog
    title={editing ? m.gallery_rename_project() : m.gallery_new_project()}
    close={() => (modal = false)}
  >
    <form class="stack" onsubmit={save}>
      {#if !editing}
        <label>
          {m.gallery_project_type()}
          <select value={type} onchange={(e) => setType(e.currentTarget.value as ProjectType)}>
            <option value="portfolio">{typeLabels.portfolio}</option>
            <option value="resume">{typeLabels.resume}</option>
          </select>
        </label>
        {#key type}<PageSizePicker label={m.size_title()} bind:size={pageSize} />{/key}
      {/if}
      <label>
        {m.gallery_project_name()}<input
          data-focus
          required
          maxlength="140"
          placeholder={m.gallery_project_example()}
          bind:value={title}
        />
      </label>
      {#if error}<p role="alert">{error}</p>{/if}
      <div class="row end">
        <button type="button" onclick={() => (modal = false)}>{m.gallery_cancel()}</button><button
          class="primary"
          disabled={busy || !title.trim()}
        >
          {editing ? m.gallery_confirm_rename() : m.gallery_create()}
        </button>
      </div>
    </form>
  </Dialog>{/if}

{#if projectToRemove}
  <Dialog
    title={projectToRemove.sample
      ? m.gallery_delete_sample_title({ name: projectToRemove.title })
      : m.gallery_schedule_delete_title({ name: projectToRemove.title })}
    closeDisabled={removing}
    close={() => (projectToRemove = undefined)}
  >
    <form class="stack" onsubmit={deleteProject} aria-busy={removing}>
      <p>{projectToRemove.sample ? m.gallery_delete_sample_body() : m.gallery_schedule_delete_body()}</p>
      {#if removeError}<p role="alert">{removeError}</p>{/if}
      <div class="row end">
        <button type="button" data-focus disabled={removing} onclick={() => (projectToRemove = undefined)}>{m.gallery_cancel()}</button>
        <button class="delete-confirm" type="submit" aria-disabled={removing}>
          {projectToRemove.sample ? m.gallery_delete_sample() : m.gallery_schedule_delete()}
        </button>
      </div>
    </form>
  </Dialog>
{/if}

<style>
  .gallery {
    padding-block-end: 72px;
  }
  header {
    min-block-size: 96px;
    justify-content: space-between;
  }
  .header-actions {
    min-inline-size: 0;
    max-inline-size: min(65%, 27rem);
  }
  .workspace-area {
    display: grid;
    justify-items: end;
    min-inline-size: 0;
    text-align: end;
  }
  .brand {
    display: flex;
    align-items: center;
    min-inline-size: 0;
    min-block-size: 44px;
  }
  .brand img {
    display: block;
    inline-size: 160px;
    max-inline-size: 100%;
    block-size: auto;
    color-scheme: only light;
  }
  main {
    margin-top: 53px;
  }
  .tools {
    margin-bottom: 29px;
    flex-wrap: wrap;
    gap: 8px 16px;
  }
  .project-tools {
    margin-inline-start: auto;
    justify-content: flex-end;
    flex-wrap: wrap;
    max-inline-size: 100%;
  }
  h1 {
    font-size: 30px;
    letter-spacing: -0.055em;
    font-weight: 710;
  }
  .project-count {
    color: color-mix(in srgb, var(--muted) 90%, var(--accent));
    font-size: .8em;
    font-weight: 550;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0;
    line-height: 0;
    vertical-align: super;
    margin-inline-start: .12em;
  }
  h1 .project-count {
    font-size: .56em;
  }
  .sort {
    position: relative;
    display: flex;
    align-items: center;
  }
  .sort select {
    appearance: none;
    font-size: 14px;
    letter-spacing: -0.025em;
    padding-block: 9px;
    padding-inline: 5px 23px;
    background: white;
    cursor: pointer;
    font-weight: 530;
  }
  .sort :global(svg) {
    position: absolute;
    inset-inline-end: 3px;
    pointer-events: none;
  }
  .search {
    position: relative;
  }
  .search input {
    padding-block: 9px;
    padding-inline: 12px 36px;
    inline-size: 200px;
    max-inline-size: 100%;
  }
  .search button {
    position: absolute;
    inset-inline-end: 0;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 42px 26px;
  }
  .project-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-block: 0 20px;
  }
  .project-filters button[aria-pressed='true'] {
    color: var(--accent);
    background: var(--subtle);
    font-weight: 650;
  }
  article {
    position: relative;
    min-width: 0;
  }
  a {
    display: block;
    border-radius: 12px;
  }
  .art {
    aspect-ratio: 16/9;
    background: #f5f5f6;
    overflow: hidden;
    border-radius: 12px;
    position: relative;
  }
  .art:after {
    content: '';
    position: absolute;
    inset: 0;
    box-shadow: inset 0 0 0 1px #06061809;
    border-radius: inherit;
  }
  .art img {
    width: 100%;
    height: 100%;
    display: block;
    object-fit: contain;
    transition: transform 0.24s ease-out;
  }
  @media (hover: hover) {
    article a:hover .art img {
      transform: scale(1.025);
    }
  }
  .caption {
    padding: 15px 72px 0 2px;
    min-width: 0;
  }
  .removable .caption {
    padding-inline-end: 108px;
  }
  .deletion-list {
    display: grid;
    gap: 8px;
  }
  .deletion {
    justify-content: space-between;
    gap: 16px;
    padding: 12px 14px;
    border: 1px solid #e5e5e9;
    border-radius: 12px;
  }
  .deletion > div {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .deletion p {
    margin-block-start: 4px;
  }
  .deletion button {
    background: var(--subtle);
  }
  .deletion-error {
    color: #ab3026;
    margin-block-end: 12px;
    overflow-wrap: anywhere;
  }
  h3 {
    font-size: 17px;
    letter-spacing: -0.034em;
  }
  .meta {
    margin-top: 7px;
    font-size: 13px;
    color: #787980;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    letter-spacing: -0.012em;
  }
  .meta b {
    font-weight: 600;
  }
  .card-actions {
    display: flex;
    position: absolute;
    right: -7px;
    bottom: 18px;
    color: #76767d;
  }
  .delete-confirm {
    color: white;
    background: #a52727;
  }
  .delete-confirm:not([aria-disabled='true']):hover {
    background: #872020;
  }
  .more-tools {
    anchor-name: --gallery-tools;
    flex: none;
  }
  #gallery-tools {
    position: fixed;
    position-anchor: --gallery-tools;
    inset: auto;
    inset-block-start: var(--gallery-tools-top, 70px);
    inset-inline-end: max(18px, 5.5vw);
    margin: 0;
    padding: 5px;
    border: 0;
    width: max-content;
    min-width: 150px;
    max-width: calc(100vw - 36px);
    border-radius: 13px;
    box-shadow:
      0 4px 24px #1414271a,
      0 0 0 1px #1414270a;
  }
  @supports (top: anchor(bottom)) {
    #gallery-tools {
      inset-block-start: calc(anchor(bottom) + 6px);
      inset-inline-end: anchor(end);
      position-try-fallbacks: flip-block;
    }
  }
  #gallery-tools :is(a, button) {
    display: flex;
    width: 100%;
    justify-content: flex-start;
    padding: 0 12px;
    font-size: 14px;
  }
  @media (max-width: 1000px) {
    .cards {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 32px 20px;
    }
    main {
      margin-top: 32px;
    }
  }
  @media (max-width: 680px) {
    .gallery {
      --gallery-tools-top: 60px;
    }
    header {
      min-block-size: 76px;
    }
    .brand img {
      inline-size: 128px;
    }
    .create-project {
      font-size: 13px;
      min-height: 37px;
      padding: 0 12px;
    }
    main {
      margin-top: 26px;
    }
    h1 {
      font-size: 24px;
    }
    .tools {
      margin-bottom: 18px;
    }
    .project-tools {
      gap: 4px;
    }
    .search input {
      inline-size: 160px;
    }
    .sort select {
      font-size: 13px;
    }
    .cards {
      grid-template-columns: 1fr;
    }
    h3 {
      font-size: 16px;
    }
    .meta {
      font-size: 12px;
    }
    .caption {
      padding-top: 12px;
    }
    .card-actions {
      bottom: 13px;
    }
  }
  @media (max-width: 400px) {
    .brand img {
      inline-size: 112px;
    }
  }
</style>
