<script lang="ts">
  import { page as routePage } from '$app/state'
  import { workspacePageUrl, workspaceUrl } from '#lib/workspace-url.ts'
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import { onMount, tick } from 'svelte'
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation'
  import { ChevronLeft, ChevronRight, Copy, Plus, Upload } from '@lucide/svelte'
  import Dialog from '#lib/Dialog.svelte'
  import FileImportDialog from '#lib/FileImportDialog.svelte'
  import { api } from '#lib/client.ts'
  import type { Skill } from '#lib/server/domains/authoring-skills/catalog.ts'
  import type { SkillScope } from '#lib/server/commands/feature-skills.ts'

  const template = '---\nname: \ndescription: \n---\n\n'
  type ScopedSkill = Skill & { scope: SkillScope }
  type SkillSummary = Pick<ScopedSkill, 'id' | 'name' | 'description' | 'scope'>
  const scopeLabels = { shared: m.gallery_skill_shared(), personal: m.gallery_skill_personal() }
  const scopes = ['shared', 'personal'] as const
  const detailUrl = (id: string) => workspacePageUrl('/skills?id=' + encodeURIComponent(id), routePage.url)
  let skills = $state.raw<SkillSummary[]>([])
  let skillId = $state<string | null>(null)
  let selected = $state.raw<ScopedSkill>()
  let cloneFrom = $state.raw<Skill>()
  let conflict = $state.raw<Skill>()
  let creating = $state(false)
  let saving = $state(false)
  let loaded = $state(false)
  let draft = $state('')
  let message = $state('')
  let loadError = $state('')
  let pending = $state<() => void>()
  let importButton = $state<HTMLButtonElement>()
  let showImport = $state(false)
  let importedBody: string | undefined
  let editor = $state<HTMLTextAreaElement>()
  let bypassNavigation = false
  let requestId = 0
  const dirty = $derived(creating || draft !== (selected?.body ?? ''))

  function select(skill?: ScopedSkill) {
    selected = skill
    creating = false
    cloneFrom = conflict = undefined
    draft = skill?.body ?? ''
    message = ''
  }

  async function refresh() {
    if (dirty || saving) return
    const request = ++requestId
    const id = skillId
    try {
      if (id) {
        const result = await api<ScopedSkill>('get_skill_file', { id })
        if (request !== requestId || dirty || saving) return
        select(result)
      } else {
        const result = await api<{ skills: SkillSummary[] }>('list_skill_files')
        if (request !== requestId || dirty || saving) return
        skills = result.skills
      }
      loaded = true
      loadError = ''
    } catch (e) {
      if (request === requestId) loadError = (e as Error).message
    }
  }

  afterNavigate(({ to }) => {
    skillId = to?.url.searchParams.get('id') || null
    select()
    loadError = ''
    loaded = false
    void refresh()
  })

  onMount(() => {
    const events = new EventSource(workspaceUrl('/api/skills/events'))
    events.onmessage = () => {
      if (loaded || loadError) void refresh()
    }
    return () => events.close()
  })

  function backToList() {
    select()
    if (skillId) void goto(workspacePageUrl('/skills', routePage.url), { replaceState: true })
    else void refresh()
  }

  function leave(action: () => void) {
    if (saving) return
    if (dirty) pending = action
    else action()
  }

  beforeNavigate(({ cancel, to, willUnload }) => {
    if (bypassNavigation || !dirty || !to || willUnload) return
    cancel()
    const destination = to.url.href
    leave(() => {
      bypassNavigation = true
      void goto(destination).finally(() => {
        bypassNavigation = false
      })
    })
  })

  function create(body = template, original?: Skill) {
    creating = true
    cloneFrom = original
    conflict = undefined
    message = ''
    draft = body
    tick().then(() => {
      editor?.focus()
      const pos = /^name:[ \t]*/m.exec(body)
      if (pos) editor?.setSelectionRange(pos.index + pos[0].length, pos.index + pos[0].length)
    })
  }

  async function closeImport() {
    showImport = false
    const body = importedBody
    importedBody = undefined
    await tick()
    if (body === undefined) importButton?.focus()
    else leave(() => create(body))
  }
  async function loadFile(file: File) {
    try {
      importedBody = await file.text()
    } catch {
      throw Error(m.gallery_file_error())
    }
  }

  function duplicate() {
    if (selected) create(selected.body.replace(/^name:[^\r\n]*/m, 'name: '), selected)
  }

  async function save() {
    if (saving || !dirty) return
    saving = true
    message = ''
    conflict = undefined
    try {
      const result = creating
        ? await api<{ skill: ScopedSkill }>('create_skill_file', {
            body: draft,
            cloneFrom: cloneFrom?.id,
            sourceHash: cloneFrom?.hash
          })
        : await api<{ skill: ScopedSkill }>('update_skill_file', {
            id: selected?.id,
            body: draft,
            expectedHash: selected?.hash
          })
      select(result.skill)
      if (result.skill.id !== skillId && !pending) {
        saving = false
        await goto(detailUrl(result.skill.id))
      }
      return true
    } catch (e) {
      if (e instanceof Error && 'status' in e && e.status === 409 && 'details' in e)
        conflict = (e.details as { current?: Skill } | undefined)?.current
      message = (e as Error).message
      return false
    } finally {
      saving = false
    }
  }

  async function changeScope(event: Event) {
    const input = event.currentTarget as HTMLSelectElement
    const current = selected
    if (!current || saving || dirty || current.readOnly) return
    const scope = input.value as SkillScope
    saving = true
    message = ''
    try {
      const updated = await api<ScopedSkill>('set_skill_scope', { id: current.id, scope, expectedHash: current.hash })
      if (skillId === current.id) select(updated)
    } catch (error) {
      input.value = current.scope
      message = (error as Error).message
    } finally {
      saving = false
    }
  }

  async function resolveLeave(keep: boolean) {
    const action = pending
    if (keep && !(await save())) {
      pending = undefined
      return
    }
    pending = undefined
    action?.()
  }
</script>

<svelte:head><title>{m.gallery_skills()} · {m.gallery_brand()}</title></svelte:head>
<svelte:window
  onbeforeunload={(event) => {
    if (dirty) event.preventDefault()
  }}
/>

<main class="gallery-frame">
  <header class="row">
    {#if skillId || creating}
      <button
        class="icon"
        disabled={saving}
        aria-label={m.gallery_back_skills()}
        onclick={() => leave(backToList)}
      >
        <ChevronLeft size={20} />
      </button>
      <h1>{creating ? m.gallery_new_skill() : (selected?.name ?? m.gallery_skills())}</h1>
      <div class="spacer"></div>
      {#if dirty}
        <button disabled={saving} class="primary" onclick={save}>{m.gallery_save()}</button>
      {:else if selected}
        <button
          class="icon"
          disabled={saving}
          title={m.gallery_duplicate()}
          aria-label={m.gallery_duplicate_skill()}
          onclick={duplicate}
        >
          <Copy size={16} />
        </button>
      {/if}
    {:else}
      <a class="btn icon" href={workspacePageUrl('/', routePage.url)} aria-label={m.gallery_back_gallery()}><ChevronLeft size={20} /></a>
      <h1>{m.gallery_skills()}</h1>
      <div class="spacer"></div>
      <button bind:this={importButton} aria-haspopup="dialog" onclick={() => (showImport = true)}>
        <Upload size={16} />{m.gallery_import()}
      </button>
      <button class="primary" onclick={() => create()}><Plus size={17} />{m.gallery_new_skill()}</button>
    {/if}
  </header>

  {#if loadError}
    <p role="alert">{loadError} <button onclick={refresh}>{m.gallery_retry()}</button></p>
  {/if}
  {#if message}
    <p role="alert">{message}</p>
  {/if}
  {#if !skillId && !creating}
    {#if skills.length}
      <nav aria-label={m.gallery_skill_list()}>
        {#each scopes as scope (scope)}
          {@const group = skills.filter((skill) => skill.scope === scope)}
          {#if group.length}
            <section class="skill-group">
              <h2>{scopeLabels[scope]}</h2>
              {#each group as skill (skill.id)}
                <a href={detailUrl(skill.id)}>
                  <span>
                    <strong>{skill.name}</strong>
                    {#if skill.description}<span class="single">{skill.description}</span>{/if}
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </a>
              {/each}
            </section>
          {/if}
        {/each}
      </nav>
    {:else if loaded && !loadError}
      <p class="helper">{m.gallery_empty_skills()}</p>
    {/if}
  {:else if selected || creating}
    <section>
      {#if !message && !creating && selected?.error}
        <p role="alert">{selected.error}</p>
      {:else if !creating && selected?.readOnly}
        <p class="helper">{m.app_skill_bundled_read_only()}</p>
      {:else if !creating && selected?.missingReferences.length}
        <p role="alert">
          {m.gallery_missing_references({
            files: new Intl.ListFormat(getLocale()).format(selected.missingReferences)
          })}
        </p>
      {/if}
      {#if conflict}
        <details>
          <summary>{m.gallery_view_disk()}</summary>
          <pre>{conflict.body}</pre>
        </details>
        <button onclick={() => create(draft.replace(/^name:[^\r\n]*/m, 'name: '))}>
          {m.gallery_save_as()}
        </button>
      {/if}
      {#if !creating && selected && !selected.readOnly}
        <div class="skill-scope">
          <label>
            {m.gallery_skill_scope()}
            <select value={selected.scope} onchange={changeScope} disabled={dirty || saving} aria-describedby="skill-scope-help">
              {#each scopes as scope (scope)}<option value={scope}>{scopeLabels[scope]}</option>{/each}
            </select>
          </label>
          <p class="helper" id="skill-scope-help">{m.gallery_skill_scope_help()}</p>
        </div>
      {/if}
      <textarea
        aria-label={m.gallery_skill_source()}
        spellcheck="false"
        readonly={saving || (!creating && !!selected?.readOnly)}
        bind:this={editor}
        bind:value={draft}
        onkeydown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 's') {
            e.preventDefault()
            void save()
          }
        }}></textarea>
    </section>
  {/if}
</main>

{#if showImport}
  <FileImportDialog
    title={m.gallery_import_skill()}
    accept=".md,.markdown,.txt,text/markdown,text/plain"
    formats=".md, .markdown, .txt"
    close={closeImport}
    onFile={loadFile}
  />
{/if}

{#if pending}
  <Dialog
    title={m.gallery_save_changes()}
    close={() => {
      if (!saving) pending = undefined
    }}
  >
    <div class="row end">
      <button disabled={saving} onclick={() => resolveLeave(false)}>{m.gallery_discard()}</button>
      <button
        disabled={saving}
        onclick={() => {
          pending = undefined
        }}
      >
        {m.gallery_keep_editing()}
      </button>
      <button disabled={saving} class="primary" onclick={() => resolveLeave(true)}>{m.gallery_save()}</button>
    </div>
  </Dialog>
{/if}

<style>
  main {
    padding-block: 24px;
  }
  header {
    margin-block-end: 24px;
    gap: 4px;
  }
  header,
  .end {
    flex-wrap: wrap;
  }
  h1 {
    font-size: 21px;
    letter-spacing: -0.04em;
  }
  h1,
  section {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  nav a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 15px 12px;
    border-radius: 12px;
    color: var(--muted);
  }
  .skill-group + .skill-group { margin-block-start: 24px; }
  .skill-group h2 { font-size: 15px; }
  .skill-scope { display: grid; gap: 8px; margin-block-end: 16px; }
  .skill-scope label { max-inline-size: 300px; }
  nav a:hover,
  nav a:focus-visible {
    background: var(--subtle);
  }
  nav a > span {
    display: grid;
    min-width: 0;
    gap: 5px;
    font-size: 14px;
    line-height: 1.45;
  }
  nav strong {
    color: #19191c;
    font-size: 16px;
    font-weight: 620;
    overflow-wrap: anywhere;
  }
  textarea,
  pre {
    display: block;
    font:
      14px/1.75 ui-monospace,
      SFMono-Regular,
      Consolas,
      monospace;
    letter-spacing: normal;
    white-space: pre-wrap;
    padding: 20px;
    border-radius: 14px;
    background: var(--subtle);
  }
  textarea {
    min-height: max(340px, calc(100dvh - 120px));
  }
  [role='alert'] {
    color: #ab3026;
    margin: 8px 0;
    font-size: 14px;
    overflow-wrap: anywhere;
  }
  details {
    font-size: 14px;
  }
  summary {
    cursor: pointer;
  }
  @media (max-width: 640px) {
    main {
      padding-block: 16px;
    }
    header {
      margin-bottom: 12px;
    }
    textarea {
      padding: 14px;
    }
  }
</style>
