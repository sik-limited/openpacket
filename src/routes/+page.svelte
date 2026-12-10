<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import { onMount, untrack, tick } from 'svelte'
  import { goto } from '$app/navigation'
  import { Plus, Search, Ellipsis, ChevronDown, X, Pencil, Trash2 } from '@lucide/svelte'
  import Dialog from '#lib/Dialog.svelte'
  import PageSizePicker from '#lib/PageSizePicker.svelte'
  import { defaultPageSize } from '#lib/page-format.ts'
  import { workspaceUrl } from '#lib/workspace-url.ts'
  import { api, projectApi, connect, removeSample, thumb, uploadFile } from '#lib/client.ts'
  import type { Summary, ProjectType } from '#lib/types.ts'
  import WorkspacePicker from './WorkspacePicker.svelte'
  let { data } = $props()
  let items = $state.raw<Summary[]>(untrack(() => data.items))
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
  let filter = $state<ProjectType | 'all'>('all')
  const typeLabels = { portfolio: m.gallery_type_portfolio(), resume: m.gallery_type_resume() }
  let search = $state<HTMLInputElement>()
  let more = $state<HTMLElement>()
  let backupFile = $state<HTMLInputElement>()
  let backupError = $state('')
  let restoredBackup = $state<{ projectId: string; missing: { path: string }[] }>()
  let sampleToRemove = $state<Summary>()
  let removeError = $state('')
  let removing = $state(false)
  let createButton = $state<HTMLButtonElement>()
  function confirmRemoveSample(item: Summary) {
    removeError = ''
    sampleToRemove = item
  }
  async function deleteSample(event: SubmitEvent) {
    event.preventDefault()
    const item = sampleToRemove
    if (!item || removing) return
    removing = true
    removeError = ''
    try {
      await removeSample(item.id, item.revision)
      items = items.filter((project) => project.id !== item.id)
      sampleToRemove = undefined
      await tick()
      createButton?.focus()
    } catch (e) {
      removeError = (e as Error).message
    } finally {
      removing = false
    }
  }
  async function restoreBackup(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    backupError = ''
    restoredBackup = undefined
    try {
      const fileId = await uploadFile(file)
      const result = await api<{ projectId: string; missingExternalReferences?: { path: string }[] }>(
        'restore_backup',
        { fileId }
      )
      if (result.missingExternalReferences?.length) {
        restoredBackup = { projectId: result.projectId, missing: result.missingExternalReferences }
        items = await api('list_projects')
      } else await goto(workspaceUrl('/p/' + result.projectId, data.workspace.id))
    } catch (e) {
      backupError = (e as Error).message
    } finally {
      input.value = ''
    }
  }
  let results = $derived(
    items
      .filter((i) => (filter === 'all' || filter === i.type) && i.title.toLowerCase().includes(query.toLowerCase().trim()))
      .sort((a, b) => (sort === 'name' ? a.title.localeCompare(b.title, getLocale()) : b.updated - a.updated))
  )
  onMount(() =>
    connect('', async () => {
      items = await api('list_projects')
    })
  )
  function show(item?: Summary) {
    editing = item
    setType(item?.type ?? (filter === 'resume' ? 'resume' : 'portfolio'))
    title = item?.title ?? ''
    error = ''
    modal = true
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
        await goto(workspaceUrl('/p/' + p.id, data.workspace.id))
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
  const plurals = new Intl.PluralRules(getLocale())
  function slideCount(count: number) {
    return plurals.select(count) === 'one' ? m.gallery_one_slide({ count }) : m.gallery_slides({ count })
  }
</script>

<svelte:head><title>{m.gallery_brand()}</title></svelte:head>
<div class="gallery">
  <header class="row">
    <a class="brand" href={workspaceUrl('/', data.workspace.id)} translate="no">
      <img src="/openpacket-wordmark-compact.svg" alt="OpenPacket" width="1244" height="375" />
    </a>
    <div class="spacer"></div>
    <button
      class="icon more-tools"
      popovertarget="gallery-tools"
      aria-label={m.gallery_more()}
      title={m.gallery_more()}
    >
      <Ellipsis size={19} />
    </button>
    <div bind:this={more} id="gallery-tools" popover="auto">
      <a class="btn" href={workspaceUrl('/skills', data.workspace.id)}>{m.gallery_skills()}</a>
      <button
        onclick={() => {
          more?.hidePopover()
          backupFile?.click()
        }}
      >
        {m.gallery_restore_backup()}
      </button>
    </div>
    <input
      type="file"
      accept=".json,application/json,application/octet-stream"
      bind:this={backupFile}
      onchange={restoreBackup}
      hidden
    />
    <button class="primary" bind:this={createButton} onclick={() => show()}><Plus size={17} />{m.gallery_new_project()}</button>
  </header>
  <main>
    {#if backupError}<p role="alert">{backupError}</p>{/if}
    {#if restoredBackup}<div role="status">
        <p>{m.gallery_missing_files({ count: restoredBackup.missing.length })}</p>
        <ul>
          {#each restoredBackup.missing as item}<li>{item.path}</li>{/each}
        </ul>
        <a href={workspaceUrl('/p/' + restoredBackup.projectId, data.workspace.id)}>{m.gallery_open_restored()}</a>
      </div>{/if}
    {#if data.workspace.name}<WorkspacePicker current={data.workspace} options={data.workspaces} />{/if}
    <div class="row tools">
      <h1>{m.gallery_all_projects()} <span>{results.length}</span></h1>
      <div class="spacer"></div>
      {#if items.length > 1 || showSearch}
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
      {#if results.length > 1}
        <div class="sort">
          <select aria-label={m.gallery_sort()} bind:value={sort}>
            <option value="updated">{m.gallery_recent()}</option><option value="name">
              {m.gallery_by_name()}
            </option>
          </select><ChevronDown size={14} />
        </div>
      {/if}
    </div>
    <div class="project-filters" role="group" aria-label={m.gallery_project_type()}>
      <button type="button" aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}>{m.gallery_filter_all()}</button>
      <button type="button" aria-pressed={filter === 'portfolio'} onclick={() => (filter = 'portfolio')}>{m.gallery_portfolios()}</button>
      <button type="button" aria-pressed={filter === 'resume'} onclick={() => (filter = 'resume')}>{m.gallery_resumes()}</button>
    </div>
    <div class="cards">
      {#each results as item (item.id)}
        <article class:removable={item.sample && data.canRemoveSample}>
          <a href={workspaceUrl('/p/' + item.id, data.workspace.id)}>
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
            {#if item.sample && data.canRemoveSample}
              <button
                class="icon"
                title={m.gallery_delete_sample()}
                aria-label={m.gallery_delete_sample_item({ name: item.title })}
                aria-haspopup="dialog"
                onclick={() => confirmRemoveSample(item)}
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
  </main>
</div>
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

{#if sampleToRemove}
  <Dialog title={m.gallery_delete_sample_title({ name: sampleToRemove.title })} close={() => (sampleToRemove = undefined)}>
    <form class="stack" onsubmit={deleteSample} aria-busy={removing}>
      <p>{m.gallery_delete_sample_body()}</p>
      {#if removeError}<p role="alert">{removeError}</p>{/if}
      <div class="row end">
        <button type="button" data-focus onclick={() => (sampleToRemove = undefined)}>{m.gallery_cancel()}</button>
        <button class="delete-confirm" type="submit" aria-disabled={removing}>{m.gallery_delete_sample()}</button>
      </div>
    </form>
  </Dialog>
{/if}

<style>
  .gallery {
    width: min(89%, 1440px);
    margin: auto;
    padding-bottom: 72px;
  }
  header {
    height: 96px;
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
    gap: 10px;
  }
  h1 {
    font-size: 30px;
    letter-spacing: -0.055em;
    font-weight: 710;
  }
  h1 span {
    font-weight: 480;
    font-size: 20px;
    color: #96969d;
    vertical-align: 3px;
    margin-left: 4px;
  }
  .sort {
    position: relative;
    display: flex;
    align-items: center;
    margin-right: 9px;
  }
  .sort select {
    appearance: none;
    font-size: 14px;
    letter-spacing: -0.025em;
    padding: 9px 23px 9px 5px;
    background: white;
    cursor: pointer;
    font-weight: 530;
  }
  .sort :global(svg) {
    position: absolute;
    right: 3px;
    pointer-events: none;
  }
  .search {
    position: relative;
  }
  .search input {
    padding: 9px 32px 9px 12px;
    width: 200px;
  }
  .search button {
    position: absolute;
    right: 0;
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
    padding: 15px 36px 0 2px;
    min-width: 0;
  }
  .removable .caption {
    padding-inline-end: 72px;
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
  }
  #gallery-tools {
    position: fixed;
    position-anchor: --gallery-tools;
    inset: 70px 16% auto auto;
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
      top: calc(anchor(bottom) + 6px);
      right: anchor(right);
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
    .gallery {
      width: 91%;
    }
    main {
      margin-top: 32px;
    }
  }
  @media (max-width: 680px) {
    .gallery {
      width: calc(100% - 36px);
    }
    header {
      height: 76px;
    }
    .brand img {
      inline-size: 128px;
    }
    header button {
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
    h1 span {
      font-size: 16px;
      vertical-align: 2px;
      margin-left: 2px;
    }
    .tools {
      gap: 3px;
      margin-bottom: 18px;
      flex-wrap: wrap;
    }
    .search {
      order: 5;
      width: 100%;
    }
    .search input {
      width: 100%;
    }
    .sort {
      margin-right: 2px;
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
  @media (max-width: 490px) {
    #gallery-tools {
      right: 18px;
    }
  }
  @media (max-width: 400px) {
    .sort {
      display: none;
    }
  }
</style>
