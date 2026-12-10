<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale, locales } from '#lib/paraglide/runtime.js'
  import { onMount, untrack } from 'svelte'
  import { Plus, Minus, RotateCcw, Pencil, Trash2, Copy } from '@lucide/svelte'
  import Dialog from './Dialog.svelte'
  import { api, downloadFile, thumb } from './client'
  import type { Project, Card, History, SlideGroup, OrderRules } from './types'
  import type { Name } from './tools'
  import { insertionRange } from './domains/sequences/group-order'
  import { inspectDependencies } from './domains/sequences/dependencies'
  import ChangeReview from './domains/review/ui/ChangeReview.svelte'
  import ExportDialog from './domains/delivery/ui/ExportDialog.svelte'
  import AppliedRules from './domains/sequences/ui/AppliedRules.svelte'
  import SubmissionList from './domains/delivery/ui/SubmissionList.svelte'
  import { saveDownload } from './domains/delivery/download'
  import ArchiveAction from './domains/library/ui/ArchiveAction.svelte'
  let {
    modal,
    p,
    id,
    write,
    select,
    close,
    flash
  }: {
    modal: string
    p: Project
    id: string
    write: (name: Name, args?: Record<string, unknown>) => Promise<Project>
    select: (id: string) => void
    close: () => void
    flash: (message: string) => void
  } = $props()
  // Existing history entries keep the language they were saved in.
  const manualSaveLabels = new Set<string>(locales.map((locale) => m.app_history_manual_save({}, { locale })))
  const headings: Record<string, string> = {
    groups: m.gallery_groups(),
    history: m.gallery_history(),
    library: m.gallery_all_slides(),
    export: m.gallery_export(),
    rename: m.gallery_rename_project(),
    review: m.gallery_review_changes()
  }
  let busy = $state(false),
    error = $state(''),
    query = $state('')
  let name = $state(untrack(() => (modal === 'rename' ? p.title : '')))
  let mode = $state<'new' | 'rename' | 'remove' | 'copy' | ''>('')
  let target = $state<SlideGroup>()
  const relations = $derived(
    Object.entries(p.dependencies ?? {}).flatMap(([pageId, links]) =>
      (['requires', 'companions'] as const).flatMap((kind) =>
        links[kind].map((relatedId) => ({ pageId, kind, relatedId }))
      )
    )
  )
  const issues = $derived.by(() => {
    const lookup = new Map<string, string>()
    if (!relations.length) return lookup
    const rules = p.activeGroupId
      ? p.slideGroups.find((s) => s.id === p.activeGroupId)?.rules
      : p.defaultRules
    for (const item of inspectDependencies(p, p.order, rules).issues) {
      lookup.set(JSON.stringify([item.pageId, item.relatedId]), item.kind)
    }
    return lookup
  })
  function releaseRelation({ pageId, kind, relatedId }: (typeof relations)[number]) {
    const links = p.dependencies?.[pageId]
    if (!links) return
    void task(async () => {
      await write('set_page_dependencies', {
        pageId,
        ...links,
        [kind]: links[kind].filter((id) => id !== relatedId)
      })
    })
  }
  function manageGroup(action: typeof mode, s?: SlideGroup) {
    mode = action
    target = s
    name = action === 'copy' ? m.gallery_copy_of({ name: s!.name }) : (s?.name ?? '')
    error = ''
  }
  function updateRules(groupId: string | null, rules: OrderRules) {
    void task(async () => {
      await write('set_sequence_rules', { sequenceId: groupId, rules })
    })
  }
  function submitGroup() {
    if (mode === 'remove') commit('remove_sequence', { sequenceId: target!.id })
    else if (mode === 'rename') commit('rename_sequence', { sequenceId: target!.id, name })
    else
      commit('save_sequence', {
        name,
        order: target?.order ?? p.order,
        job: target?.job,
        rules: target?.rules,
        apply: true
      })
  }
  let hasMore = $state(false)
  let history = $state<History[]>([]),
    pageOnly = $state(false)
  let showArchived = $state(false)
  let searchResults = $state.raw<string[]>([])
  let searching = $state(false)
  let map = $derived(new Map(p.pages.map((c) => [c.id, c])))
  let matches = $derived(
    (showArchived
      ? p.pages.filter((c) => !query.trim() || c.title.toLowerCase().includes(query.trim().toLowerCase()))
      : query.trim()
        ? searchResults.map((id) => map.get(id)).filter((c): c is Card => !!c)
        : p.pages
    ).filter((c) => (showArchived ? !!c.archived : !c.archived))
  )
  let active = $state(untrack(() => p.order.slice()))
  function addToGroup(ids: string[]) {
    const end = insertionRange({ ...p, order: active }).end
    active = [...active.slice(0, end), ...ids, ...active.slice(end)]
  }
  const position = $derived(new Map(active.map((id, i) => [id, i + 1])))
  const available = $derived(matches.filter((card) => !position.has(card.id)).map((card) => card.id))
  const orderChanged = $derived(active.length !== p.order.length || active.some((id, i) => id !== p.order[i]))
  async function task(fn: () => Promise<void>) {
    if (busy) return
    busy = true
    error = ''
    try {
      await fn()
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
  async function historyFor(only: boolean, more = false) {
    await task(async () => {
      const list = await api<History[]>('history', {
        projectId: p.id,
        pageId: only ? id : undefined,
        before: more ? history.at(-1)?.revision : undefined
      })
      hasMore = list.length === 100
      pageOnly = only
      history = more ? [...history, ...list] : list
    })
  }
  onMount(() => {
    if (modal === 'history') void historyFor(false)
  })
  $effect(() => {
    const q = query.trim()
    searchResults = []
    const requested = !!q && !showArchived
    searching = requested
    if (!requested) return
    const projectId = p.id
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const result = await api<{ hits: { id: string }[] }>(
          'search_memory',
          { projectId, query: q, limit: 100, scope: 'editor', includeRelated: false },
          false,
          controller.signal
        )
        if (!controller.signal.aborted) searchResults = result.hits.map(({ id }) => id)
      } catch (e) {
        if (!controller.signal.aborted) error = (e as Error).message
      } finally {
        if (!controller.signal.aborted) searching = false
      }
    }, 170)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  })
  function backup() {
    void task(async () => {
      const { fileId } = await api<{ fileId: string }>('create_backup', { projectId: p.id })
      saveDownload(await downloadFile(fileId), 'openpacket-backup.json')
    })
  }
  function commit(action: Name, args: Record<string, unknown> = {}, message = '') {
    void task(async () => {
      await write(action, args)
      close()
      if (message) flash(message)
    })
  }
  const plurals = new Intl.PluralRules(getLocale())
  function slideCount(count: number) {
    return plurals.select(count) === 'one' ? m.gallery_one_slide({ count }) : m.gallery_slides({ count })
  }
</script>

<Dialog title={headings[modal]} {close} width={modal === 'export' || modal === 'rename' ? 430 : 520}>
  <div class="stack">
    {#if modal === 'rename'}
      <form
        class="stack"
        onsubmit={(e) => {
          e.preventDefault()
          commit('rename_project', { title: name })
        }}
      >
        <input data-focus aria-label={m.gallery_project_name()} bind:value={name} maxlength="140" /><button
          class="primary"
          disabled={!name.trim() || busy}
        >
          {m.gallery_confirm_rename()}
        </button>
      </form>
    {:else if modal === 'library'}
      <input
        data-focus
        type="search"
        placeholder={m.gallery_search_slides()}
        aria-label={m.gallery_wiki_search()}
        bind:value={query}
      />
      {#if showArchived || p.pages.some((card) => card.archived)}
        <label class="archived">
          <input type="checkbox" bind:checked={showArchived} />{m.gallery_archived_only()}
        </label>
      {/if}
      <div class="scroll">
        {#each matches as c (c.id)}
          {@const number = position.get(c.id)}
          <div class="line row">
            <button
              class="lookup"
              onclick={() => {
                select(c.id)
                close()
              }}
            >
              <img
                src={thumb(c.version, { projectId: p.id, revision: p.revision, pageId: c.id })}
                alt=""
                loading="lazy"
              /><span class="single">{c.title}</span>
            </button>
            <ArchiveAction
              project={p}
              pageId={c.id}
              archived={c.archived}
              onconfirm={async (archived) => {
                await write('set_page_archived', { pageId: c.id, archived })
                flash(archived ? m.gallery_archived() : m.gallery_unarchived())
              }}
            />
            <span class="order">{number ?? '–'}</span>
            <button
              class="icon"
              disabled={active.length === 1 && !!number}
              aria-label={number
                ? m.gallery_exclude_slide({ name: c.title })
                : m.gallery_add_slide({ name: c.title })}
              onclick={() => (number ? (active = active.filter((i) => i !== c.id)) : addToGroup([c.id]))}
            >
              {#if number}<Minus size={16} />{:else}<Plus size={16} />{/if}
            </button>
          </div>
        {:else}<p class="helper" role="status">
            {searching ? m.gallery_searching() : m.gallery_no_results()}
          </p>{/each}
      </div>
      <div class="row library-actions">
        {#if available.length && !showArchived}
          <button disabled={busy} onclick={() => addToGroup(available)}>
            {query.trim() ? m.gallery_add_results() : m.gallery_add_all()}
          </button>
        {/if}
        <div class="spacer"></div>
        <button
          class="primary"
          disabled={busy || !orderChanged}
          onclick={() => commit('set_order', { order: active })}
        >
          {plurals.select(active.length) === 'one'
            ? m.gallery_apply_one({ count: active.length })
            : m.gallery_apply_slides({ count: active.length })}
        </button>
      </div>
    {:else if modal === 'groups'}
      {#if mode}
        <form
          class="stack"
          onsubmit={(e) => {
            e.preventDefault()
            submitGroup()
          }}
        >
          {#if mode === 'remove'}
            <p>{m.gallery_delete_group({ name: target?.name ?? '' })}</p>
          {:else}
            <label>
              {mode === 'rename'
                ? m.gallery_rename()
                : mode === 'copy'
                  ? m.gallery_copy_name()
                  : m.gallery_new_group_name()}
              <input
                aria-label={m.gallery_group_name()}
                maxlength="140"
                required
                bind:value={name}
                placeholder={m.gallery_group_example()}
              />
            </label>
          {/if}
          <div class="row end">
            <button type="button" onclick={() => manageGroup('')}>{m.gallery_cancel()}</button>
            <button class="primary" disabled={busy || (!name.trim() && mode !== 'remove')}>
              {mode === 'rename'
                ? m.gallery_confirm_rename()
                : mode === 'remove'
                  ? m.gallery_delete()
                  : mode === 'copy'
                    ? m.gallery_copy()
                    : m.gallery_create_in_order()}
            </button>
          </div>
        </form>
      {:else}
        <div class="scroll">
          <div class="row slideGroup">
            <button
              class="pick"
              aria-pressed={!p.activeGroupId}
              onclick={() => (p.activeGroupId ? commit('load_sequence', { sequenceId: null }) : close())}
            >
              <span class="single">{m.gallery_default_group()}</span><small>
                {slideCount(p.baseOrder?.length ?? p.order.length)}
              </small>
            </button>
          </div>
          {#if p.defaultRules}
            <AppliedRules
              rules={p.defaultRules}
              pages={map}
              {busy}
              change={(rules) => updateRules(null, rules)}
            />
          {/if}
          {#each p.slideGroups as slideGroup (slideGroup.id)}
            <div class="row slideGroup">
              <button
                class="pick"
                aria-pressed={p.activeGroupId === slideGroup.id}
                onclick={() =>
                  p.activeGroupId === slideGroup.id
                    ? close()
                    : commit('load_sequence', { sequenceId: slideGroup.id })}
              >
                <span class="single">{slideGroup.name}</span><small>
                  {slideCount(slideGroup.order.length)}
                </small>
              </button>
              <button
                class="icon"
                aria-label={m.gallery_rename_item({ name: slideGroup.name })}
                title={m.gallery_rename()}
                onclick={() => manageGroup('rename', slideGroup)}
              >
                <Pencil size={15} />
              </button>
              <button
                class="icon"
                aria-label={m.gallery_copy_item({ name: slideGroup.name })}
                title={m.gallery_copy()}
                onclick={() => manageGroup('copy', slideGroup)}
              >
                <Copy size={15} />
              </button>
              <button
                class="icon"
                aria-label={m.gallery_delete_item({ name: slideGroup.name })}
                title={m.gallery_delete()}
                onclick={() => manageGroup('remove', slideGroup)}
              >
                <Trash2 size={15} />
              </button>
            </div>
            {#if slideGroup.rules}
              <AppliedRules
                rules={slideGroup.rules}
                pages={map}
                {busy}
                change={(rules) => updateRules(slideGroup.id, rules)}
              />
            {/if}
          {/each}
        </div>
        {#if relations.length}
          <details class="relations">
            <summary>
              {m.gallery_dependencies({ count: relations.length })}{#if issues.size}
                · {m.gallery_needs_review({ count: issues.size })}{/if}
            </summary>
            <div class="scroll">
              {#each relations as link (link.pageId + ':' + link.kind + ':' + link.relatedId)}
                {@const title = map.get(link.pageId)?.title ?? link.pageId}
                {@const other = map.get(link.relatedId)?.title ?? link.relatedId}
                {@const issue = issues.get(JSON.stringify([link.pageId, link.relatedId]))}
                <div class="row">
                  <div class="grow">
                    {link.kind === 'requires'
                      ? m.gallery_requires({ title, other })
                      : m.gallery_companions({ title, other })}
                    {#if issue}
                      <p>
                        {issue === 'order'
                          ? m.gallery_check_order()
                          : issue === 'excluded'
                            ? m.gallery_rule_conflict()
                            : m.gallery_missing_in_group()}
                      </p>
                    {/if}
                  </div>
                  <button
                    disabled={busy}
                    aria-label={m.gallery_unlink_pair({ title, other })}
                    onclick={() => releaseRelation(link)}
                  >
                    {m.gallery_unlink()}
                  </button>
                </div>
              {/each}
            </div>
          </details>
        {/if}
        <button class="primary" onclick={() => manageGroup('new')}>
          <Plus size={16} />{m.gallery_new_group()}
        </button>
      {/if}
    {:else if modal === 'review'}
      {#each (p.proposals ?? []).filter((proposal) => !proposal.applied) as proposal (proposal.id)}
        <ChangeReview
          project={{
            id: p.id,
            name: p.title,
            revision: p.revision,
            versions: Object.fromEntries(p.pages.map((page) => [page.id, String(page.version)]))
          }}
          {proposal}
          approve={async ({ proposalId, changeIds }) => {
            await write('apply_change_proposal', { proposalId, changeIds })
            close()
            flash(m.gallery_applied())
          }}
        />
      {:else}<p class="helper">{m.gallery_nothing_to_review()}</p>{/each}
    {:else if modal === 'history'}
      <div class="segment">
        <button aria-pressed={!pageOnly} onclick={() => historyFor(false)}>
          {m.gallery_project()}
        </button><button aria-pressed={pageOnly} onclick={() => historyFor(true)}>
          {m.gallery_this_slide()}
        </button>
      </div>
      <div class="scroll">
        {#each history as item}
          <div class="line row">
            {#if item.version}<img alt="" src={thumb(item.version, {projectId:p.id, revision:item.revision})} loading="lazy" />{/if}
            <div class="grow">
              <strong class:accent={item.kind === 'save'}>
                {item.kind === 'save' ? m.gallery_manual_save() : m.gallery_autosave()}
              </strong>
              {#if item.label && !manualSaveLabels.has(item.label)}
                · {item.label}
              {/if}
              <p class="helper">v{item.revision} · {new Date(item.at).toLocaleString(getLocale())}</p>
            </div>
            {#if item.revision === p.revision}<span class="muted">{m.gallery_current()}</span>{:else}<button
                disabled={busy}
                onclick={() =>
                  commit(
                    'restore',
                    { revision: item.revision, pageId: pageOnly ? id : undefined },
                    m.gallery_restored()
                  )}
              >
                <RotateCcw size={15} />{m.gallery_restore()}
              </button>{/if}
          </div>
        {/each}
        {#if hasMore}<button onclick={() => historyFor(pageOnly, true)}>
            {m.gallery_older_versions()}
          </button>{/if}
      </div>
      {#if !pageOnly}
        <button class="backup" type="button" disabled={busy} onclick={backup}>
          {m.gallery_download_backup()}
        </button>
        <SubmissionList
          projectId={p.id}
          createGroup={async (submissionId, name) => {
            await write('create_sequence_from_submission', { submissionId, name })
          }}
        />
      {/if}
    {:else if modal === 'export'}
      <ExportDialog
        {p}
        pageId={id}
        setVisibility={(pageId, visibility) => write('set_page_visibility', { pageId, visibility })}
      />
    {:else if busy}<p class="helper">{m.gallery_loading()}</p>{/if}
    {#if error}<div class="warn" role="alert">{error}</div>{/if}
  </div>
</Dialog>

<style>
  .library-actions,
  .end {
    flex-wrap: wrap;
  }
  .archived {
    display: flex;
    align-items: center;
    font-size: 13px;
  }
  .archived input {
    width: auto;
    accent-color: var(--accent);
  }
  .backup {
    font-size: 13px;
    color: #656570;
  }
  .relations {
    font-size: 13px;
    color: #656570;
    overflow-wrap: anywhere;
  }
  .relations summary {
    padding: 6px 0;
    cursor: pointer;
  }
  .relations p {
    color: #864d0d;
  }
  .slideGroup {
    gap: 1px;
    padding-block: 4px;
  }
  .pick {
    flex: 1;
    justify-content: flex-start;
    min-width: 0;
    height: 42px;
  }
  .pick[aria-pressed='true'] {
    color: var(--green);
    background: #e1f4ea;
    font-weight: 650;
  }
  .pick small {
    color: var(--muted);
    font-weight: 450;
  }
  .slideGroup .icon {
    color: var(--muted);
    min-width: 31px;
  }
  .segment button {
    flex: 1;
    padding: 0 9px;
  }
  .scroll {
    max-height: 48dvh;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .line {
    font-size: 14px;
    gap: 14px;
    min-height: 62px;
    padding: 8px 2px;
    overflow-wrap: anywhere;
  }
  .grow,
  .lookup {
    flex: 1;
    min-width: 0;
  }
  .lookup {
    justify-content: start;
    padding: 3px;
    gap: 14px;
  }
  .line img {
    width: 82px;
    height: 52px;
    object-fit: contain;
    border-radius: 6px;
    box-shadow: 0 0 0 1px #1012220a;
  }
  .order {
    color: var(--accent);
    font-weight: 600;
  }
  .warn {
    font-size: 14px;
    background: #fff5e4;
    color: #864d0d;
    border-radius: 10px;
    padding: 13px 17px;
    line-height: 1.6;
    overflow-wrap: anywhere;
  }
  @media (max-width: 650px) {
    .line {
      flex-wrap: wrap;
      gap: 8px;
    }
    .line img {
      width: 60px;
    }
    .slideGroup .icon {
      min-width: 29px;
    }
    .pick {
      padding: 0 6px;
    }
  }
</style>
