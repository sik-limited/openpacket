<script lang="ts">
  import { page as routePage } from '$app/state'
  import { workspaceFromUrl, workspaceUrl } from '#lib/workspace-url.ts'
  import { m } from '#lib/paraglide/messages.js'
  import { beforeNavigate, goto } from '$app/navigation'
  import { onMount, untrack, tick } from 'svelte'
  import {
    Settings,
    ChevronLeft,
    ChevronDown,
    PanelLeft,
    PanelRight,
    ArrowDownToLine,
    Save,
    Check,
    FileDiff,
    FolderOpen,
    AlertCircle,
    Clock3,
    History as HistoryIcon,
    X
  } from '@lucide/svelte'
  import type { Project, Slide, Card } from './types'
  import type { Name } from './tools'
  import { api, projectApi, connect, shareEditor } from './client'
  import { projectRegions } from './domains/sequences/group-regions'
  import { assertGroupOrder, followOrder, insertionRange } from './domains/sequences/group-order'
  import { reorder } from '@atlaskit/pragmatic-drag-and-drop/utils/reorder'
  import SlideMenu from './domains/sequences/ui/SlideMenu.svelte'
  import type { RailEdit } from './domains/sequences/rail-drop'
  import SlideRail from './domains/sequences/ui/SlideRail.svelte'
  import { transferGroupPage, type GroupDrop } from './domains/board/model/group-transfer'
  import { PreviewSources, previewRequest } from './domains/board/preview-sources'
  import Board from './Board.svelte'
  import Actions from './Actions.svelte'
  import ProjectSettings from './ProjectSettings.svelte'
  import Dialog from './Dialog.svelte'
  import AssetManager from './domains/library/ui/AssetManager.svelte'
  import { applyFontOperation, insertMediaOperation, type ProjectAsset } from './domains/library/asset-snippets'
  import Info, { type InfoDraft } from './Info.svelte'
  import { SvelteMap } from 'svelte/reactivity'
  let { initial }: { initial: Project } = $props()
  const previewSources = new PreviewSources(untrack(() => initial.id))
  let p = $state.raw(untrack(() => initial)),
    preview = $state.raw<Slide & Card & { presentationRevision?: number }>()
  let previewError = $state('')
  let id = $state(untrack(() => initial.order[0])),
    focused = $state(untrack(() => initial.type === 'resume')),
    left = $state(true),
    right = $state(false),
    online = $state(true)
  let modal = $state(''),
    toast = $state(''),
    pending = $state(0)
  let droppedFiles = $state.raw<File[]>()
  let filesDragging = $state(false)
  let dragFeedback: ReturnType<typeof setTimeout>
  let selecting = $state(false)
  let selectedIds = $state<string[]>([])
  const selectedSet = $derived(new Set(selectedIds))
  let board: Board
  let slideMenu: SlideMenu
  let settingsButton: HTMLButtonElement
  type PageDraft = InfoDraft & { edits?: Record<string, string> }
  const drafts = new SvelteMap<string, PageDraft>()
  let savedTextVersion = $state<number>()
  let writingInfo = $state('')
  let saveIssue = $state('')
  let autosave: ReturnType<typeof setTimeout>
  let infoTask: Promise<boolean> | undefined
  const saveStatus = $derived(
    saveIssue
      ? m.editor_unsaved()
      : pending || writingInfo
        ? m.editor_saving()
        : drafts.size
          ? m.editor_save_pending()
          : m.editor_autosaved()
  )
  let cards = $derived(new Map(p.pages.map((c) => [c.id, c])))
  let selected = $derived(cards.get(id)!),
    index = $derived(p.order.indexOf(id))
  let optimistic = $state.raw<Project>()
  const display = $derived(optimistic?.revision === p.revision ? optimistic : p)

  const groupLayout = $derived(projectRegions(display))
  let railPreview = $state.raw<RailEdit>()
  const railEdit = $derived(railPreview?.draft.revision === p.revision && !pending ? railPreview : undefined)
  const boardProject = $derived(railEdit?.draft ?? display)
  const boardRegions = $derived(boardProject === display ? groupLayout : projectRegions(boardProject))
  function previewRail(edit?: RailEdit) {
    railPreview = edit
  }
  async function commitRail(edit: RailEdit) {
    if (pending || optimistic || edit.draft.revision !== p.revision) return
    railPreview = undefined
    if (edit.name === 'transfer_group_page') return transfer(edit.args, edit.draft)
    optimistic = edit.draft
    try {
      await write(edit.name, { ...edit.args }, edit.draft.revision)
    } catch (error) {
      flash((error as Error).message)
    } finally {
      optimistic = undefined
    }
  }
  let activeGroup = $derived(display.slideGroups.find((s) => s.id === display.activeGroupId))
  const pendingReviews = $derived(p.proposals?.filter((proposal) => !proposal.applied).length ?? 0)
  let t: ReturnType<typeof setTimeout>
  function flash(msg: string) {
    toast = msg
    clearTimeout(t)
    t = setTimeout(() => (toast = ''), 3000)
  }
  let boardGroupTarget: string | undefined
  async function switchGroup(groupId: string) {
    if (boardGroupTarget || p.activeGroupId === groupId) return
    boardGroupTarget = groupId
    try {
      await send('load_sequence', { sequenceId: groupId })
    } finally {
      boardGroupTarget = undefined
    }
  }
  function accept(next: Project) {
    if (next.revision <= p.revision) return
    const switched = p.activeGroupId !== next.activeGroupId
    for (const card of next.pages) {
      const previous = cards.get(card.id)
      if (previous?.version === card.version && previous.previewKey === card.previewKey)
        card.previewRevision = previous.previewRevision ?? p.revision
    }
    const previousIndex = p.order.indexOf(id)
    p = next
    if (switched && (!boardGroupTarget || boardGroupTarget !== next.activeGroupId))
      void tick().then(() => board?.fit())
    for (const key of drafts.keys()) if (!cards.has(key)) drafts.delete(key)
    if (!cards.has(id)) {
      id = p.order[Math.max(0, Math.min(previousIndex, p.order.length - 1))]
    }
  }
  async function sync(rev: number) {
    if (rev <= p.revision) return
    try {
      accept(await projectApi('get_project', { projectId: p.id }))
    } catch (e) {
      flash((e as Error).message)
    }
  }
  onMount(() => {
    if (innerWidth <= 650) left = false
    const compact = matchMedia('(max-width: 940px)')
    function resize() {
      if (compact.matches && left && right) left = false
    }
    compact.addEventListener('change', resize)
    const off = connect(p.id, sync, (v) => (online = v))
    return () => {
      compact.removeEventListener('change', resize)
      clearTimeout(t)
      clearTimeout(autosave)
      clearTimeout(dragFeedback)
      previewSources.clear()
      off()
    }
  })
  // Only share identifiers and save state. Draft text stays in this tab.
  $effect(() => {
    const projectId = p.id
    const state = {
      revision: p.revision,
      pageId: id,
      selectedIds: selectedIds.filter((key) => cards.has(key)),
      dirtyPageIds: [...drafts.keys()],
      saving: pending > 0 || !!writingInfo
    }
    void shareEditor(projectId, state)
    const heartbeat = setInterval(() => void shareEditor(projectId, state), 15000)
    return () => clearInterval(heartbeat)
  })
  onMount(() => {
    const projectId = p.id
    const leave = () => void shareEditor(projectId, null)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  })
  // React to the content identity even when a project update replaces the card object.
  const selectionPreviewKey = $derived(selected && previewRequest(selected, p.revision).key)
  const needsSelectedSlide = $derived(focused || right)
  const projectId = $derived(p.id)
  $effect(() => {
    previewError = ''
    if (!needsSelectedSlide || !selectionPreviewKey) return
    const request = untrack(() => previewRequest(selected, p.revision))
    const { pageId } = request
    const requestedProject = projectId
    const controller = new AbortController()
    untrack(() => previewSources.load(request, controller.signal))
      .then((value) => {
        if (!controller.signal.aborted) preview = value
      })
      .catch(async (error) => {
        if (controller.signal.aborted) return
        previewError = error.message
        // A broken template should not prevent editing the source title and notes.
        // Raw pages lack presentationRevision, so the board never renders them as a preview.
        try {
          const source = await api<Card & Slide>(
            'get_page',
            { projectId: requestedProject, pageId },
            false,
            controller.signal
          )
          if (!controller.signal.aborted) preview = source
        } catch (e) {
          if (!controller.signal.aborted) flash((e as Error).message)
        }
      })
    return () => controller.abort()
  })
  let queue = Promise.resolve()
  function write(name: Name, args: Record<string, unknown> = {}, reviewedRevision?: number) {
    pending++
    const task = queue
      .then(async () => {
        if (reviewedRevision !== undefined && reviewedRevision !== p.revision)
          throw Error(m.editor_project_changed())
        const next = await projectApi(name, { projectId: p.id, expectedRevision: p.revision, ...args })
        accept(next)
        if (name === 'add_page') await focus(next.pages.at(-1)!.id)
        if (name === 'load_sequence') {
          const keep = boardGroupTarget === next.activeGroupId && next.order.includes(id)
          await select(keep ? id : next.order[0])
        }
        if (name === 'save_project') flash(m.editor_saved())
        if (name === 'restore') {
          await tick()
          board.fit()
        }
        return next
      })
      .finally(() => pending--)
    queue = task.then(
      () => {},
      () => sync(Infinity)
    )
    return task
  }
  async function send(name: Name, args: Record<string, unknown> = {}, revision?: number) {
    try {
      await write(name, args, revision)
    } catch (e) {
      flash((e as Error).message)
    }
  }
  async function select(i: string) {
    id = i
    await tick()
    document.getElementById('slide-' + i)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  async function focus(i: string) {
    if (innerWidth <= 650) {
      left = false
      right = false
    }
    await select(i)
    board.focus(i)
  }
  function togglePanel(side: 'left' | 'right') {
    if (side === 'left') {
      left = !left
      if (left && innerWidth <= 940) right = false
    } else {
      right = !right
      if (right && innerWidth <= 940) left = false
    }
  }
  async function transfer(drop: GroupDrop, draft: Project) {
    if (pending || optimistic || boardGroupTarget || draft.revision !== p.revision) {
      flash(m.editor_retry_move())
      return
    }
    boardGroupTarget = drop.targetGroupId
    optimistic = draft
    try {
      await write('transfer_group_page', { ...drop }, draft.revision)
      await select(drop.pageId)
    } catch (error) {
      flash((error as Error).message)
    } finally {
      optimistic = undefined
      boardGroupTarget = undefined
    }
  }
  async function reorderSlides(order: string[]) {
    if (pending || optimistic) return
    try {
      assertGroupOrder(p, order)
      const draft = { ...p, pages: p.pages.map((card) => ({ ...card })) }
      followOrder(draft, order)
      optimistic = { ...draft, order }
      await write('set_order', { order, followOrder: true }, p.revision)
    } catch (error) {
      flash((error as Error).message)
    } finally {
      optimistic = undefined
    }
  }
  function move(from: string, to: number) {
    const startIndex = p.order.indexOf(from)
    if (startIndex < 0 || startIndex === to || to < 0 || to >= p.order.length) return
    void reorderSlides(reorder({ list: p.order, startIndex, finishIndex: to }))
  }
  function detach(pageId: string, position?: { x: number; y: number }) {
    const stackId = p.stacks?.find((s) => s.pageIds.includes(pageId))?.id
    return send('detach_page', { pageId, stackId, position }, p.revision)
  }
  function toggle(i: string) {
    if (p.order.includes(i) && p.order.length === 1) return
    if (p.order.includes(i)) return send('detach_page', { pageId: i }, p.revision)
    const index = activeGroup?.emptySlot?.index ?? insertionRange(p).end
    if (p.activeGroupId && !p.slideGroups.some((g) => g.order.includes(i))) {
      const drop = { pageId: i, targetGroupId: p.activeGroupId, index }
      try {
        return transfer(drop, transferGroupPage(p, drop))
      } catch (error) {
        return flash((error as Error).message)
      }
    }
    const order = [...p.order]
    order.splice(index, 0, i)
    return send('set_order', { order }, p.revision)
  }
  function link(a: string, b: string) {
    const order = p.order.filter((i) => i !== b)
    if (!order.includes(a)) order.push(a)
    order.splice(order.indexOf(a) + 1, 0, b)
    if (p.order.includes(a) && p.order.includes(b)) void reorderSlides(order)
    else send('set_order', { order }, p.revision)
  }
  function editText(key: string, text: string) {
    const draft = drafts.get(id)
    if (preview?.id !== id || (!draft && preview.version !== selected.version)) return
    const { version, title, notes } = draft ?? preview
    updateDraft(id, { version, title, notes, edits: { ...draft?.edits, [key]: text } })
  }
  function editInfo(value?: InfoDraft) {
    const draft = drafts.get(id)
    if (!draft?.edits || draft.version !== selected.version) return updateDraft(id, value)
    const info = value ?? preview
    if (!info) return
    const { version, title, notes } = info
    updateDraft(id, { version, title, notes, edits: draft.edits })
  }
  function updateDraft(pageId: string, draft?: PageDraft) {
    if (draft) drafts.set(pageId, draft)
    else drafts.delete(pageId)
    saveIssue = ''
    clearTimeout(autosave)
    if (drafts.size) autosave = setTimeout(() => void flushInfo(false), 700)
  }

  async function persistInfo(manual: boolean) {
    saveIssue = ''
    for (const pageId of [...drafts.keys()]) {
      const draft = drafts.get(pageId)
      if (!draft) continue
      if (!cards.has(pageId)) {
        drafts.delete(pageId)
        continue
      }
      writingInfo = pageId
      try {
        if (!draft.title.trim()) throw Error(m.editor_title_required())
        if (cards.get(pageId)?.version !== draft.version) throw Error(m.editor_slide_changed())
        const title = draft.title.trim()
        const next = await write('patch_page', {
          pageId,
          expectedVersion: draft.version,
          title,
          notes: draft.notes,
          operations:
            draft.edits &&
            Object.entries(draft.edits).map(([id, text]) => ({
              op: 'set_text',
              selector: '#' + id,
              text
            }))
        })
        const version = next.pages.find((card) => card.id === pageId)!.version
        if (draft.edits) savedTextVersion = version
        if (preview?.id === pageId && preview.version === draft.version)
          preview = { ...preview, title, notes: draft.notes, version, presentationRevision: next.revision }
        // A newer keystroke during the request belongs to the version we just wrote.
        const latest = drafts.get(pageId)
        if (latest === draft) drafts.delete(pageId)
        else if (latest && latest.version === draft.version) drafts.set(pageId, { ...latest, version })
      } catch (e) {
        saveIssue = (e as Error).message
        if (manual) {
          await select(pageId)
          if (!right) togglePanel('right')
          flash(saveIssue)
          return false
        }
      } finally {
        writingInfo = ''
      }
    }
    return !saveIssue
  }

  async function flushInfo(manual = true): Promise<boolean> {
    clearTimeout(autosave)
    while (infoTask) await infoTask
    if (!drafts.size) return true
    infoTask = persistInfo(manual)
    try {
      if (!(await infoTask)) return false
    } finally {
      infoTask = undefined
    }
    return manual && drafts.size ? flushInfo() : true
  }

  async function erase(pageId: string) {
    if (!(await flushInfo())) return
    try {
      await write('delete_page', { pageId }, p.revision)
      flash(m.editor_slide_deleted())
    } catch (error) {
      flash((error as Error).message)
    }
  }
  async function step(direction: 'undo' | 'redo') {
    if (board.cancelMove() || !(await flushInfo())) return
    await send(direction)
  }
  async function saveProject() {
    if (await flushInfo()) await send('save_project')
  }

  async function openSaved(name: 'history' | 'export' | 'settings') {
    if (!(await flushInfo())) return
    await queue
    modal = name
  }

  async function closeProjectSettings() {
    modal = ''
    await tick()
    settingsButton?.focus()
  }

  function openAssets(files?: File[]) {
    droppedFiles = files
    modal = 'assets'
  }

  function closeAssets() {
    droppedFiles = undefined
    modal = ''
  }

  function assetDragOver(event: DragEvent) {
    const transfer = event.dataTransfer
    if (!transfer?.types.includes('Files')) return
    event.preventDefault()
    transfer.dropEffect = 'copy'
    filesDragging = true
    clearTimeout(dragFeedback)
    dragFeedback = setTimeout(() => (filesDragging = false), 750)
  }

  function assetDrop(event: DragEvent) {
    const transfer = event.dataTransfer
    if (!transfer || (!transfer.types.includes('Files') && !transfer.files.length)) return
    event.preventDefault()
    clearTimeout(dragFeedback)
    filesDragging = false
    openAssets(Array.from(transfer.files))
  }

  async function applyPageAsset(asset: ProjectAsset) {
    const pageId = id
    if (!(await flushInfo())) throw Error(saveIssue || m.editor_unsaved())
    await queue
    const revision = p.revision
    const source = await api<Slide & Card & { revision: number }>('get_page', { projectId: p.id, pageId })
    if (p.revision !== revision || source.revision !== revision || source.version !== cards.get(pageId)?.version)
      throw Error(m.editor_project_changed())
    const operation = asset.mime.startsWith('font/')
      ? applyFontOperation(source.css, asset.hash)
      : insertMediaOperation(source.html, asset)
    if (operation) {
      await write('patch_page', { pageId, expectedVersion: source.version, operations: [operation] }, revision)
    }
  }

  beforeNavigate(({ cancel, to, willUnload }) => {
    if (willUnload || !to || (!drafts.size && !pending)) return
    cancel()
    const destination = to.url.href
    void flushInfo().then(async (ok) => {
      if (!ok) return
      await queue
      await goto(destination)
    })
  })
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && board?.cancelMove()) {
      e.preventDefault()
      return
    }
    if (modal || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return
    const command = (e.ctrlKey || e.metaKey) && !e.altKey
    if (command && (e.code === 'KeyS' || e.key.toLowerCase() === 's')) {
      e.preventDefault()
      void saveProject()
      return
    }
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement ||
      (e.target instanceof HTMLElement && e.target.isContentEditable)
    )
      return
    if (document.querySelector(':popover-open')) return
    if (e.code === 'Space' && !command && !e.altKey) {
      // A toolbar button may still have focus when a pan starts.
      board.hand(true)
      if (!(e.target instanceof HTMLElement && e.target.closest('button, a, [role="button"]')))
        e.preventDefault()
      return
    }
    if (command && (e.code === 'KeyZ' || e.key.toLowerCase() === 'z' || (e.ctrlKey && e.code === 'KeyY'))) {
      e.preventDefault()
      void step(e.shiftKey || e.code === 'KeyY' ? 'redo' : 'undo')
      return
    }
    if (!command && !e.altKey && !selecting && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault()
      if (!e.repeat)
        void slideMenu.request(
          e.target instanceof HTMLElement && e.target.id.startsWith('slide-') ? e.target.id.slice(6) : id
        )
      return
    }
    if (selecting) {
      if (e.key === 'Escape') board.stopSelecting()
      else if (
        selectedIds.length &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey
      ) {
        e.preventDefault()
        board.nudge(e.key, e.shiftKey ? 10 : 1)
      }
      return
    }
    if (e.key === 'Escape') {
      if (innerWidth <= 650 && (left || right)) {
        left = false
        right = false
      } else board.fit()
    }
    if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault()
      const dir = ['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : -1
      if (p.order[index + dir]) {
        if (e.altKey && index !== -1) move(id, index + dir)
        else focus(p.order[index + dir])
      }
    }
  }
</script>

<svelte:head><title>{p.title} · {m.gallery_brand()}</title></svelte:head>
<svelte:window
  ondragenter={assetDragOver}
  ondragover={assetDragOver}
  ondrop={assetDrop}
  onkeydown={key}
  onbeforeunload={(event) => {
    if (drafts.size || pending) event.preventDefault()
  }}
/>
<svelte:document
  onvisibilitychange={() => {
    if (document.hidden && drafts.size) void flushInfo(false)
  }}
/>
<div class="workspace">
  <header class="row">
    <a class="btn icon" href={workspaceUrl("/", workspaceFromUrl(routePage.url))} title={m.editor_gallery()} aria-label={m.editor_back_gallery()}>
      <ChevronLeft size={20} />
    </a>
    <button
      class="icon panelToggle"
      title={m.editor_contents()}
      aria-label={m.editor_contents()}
      aria-expanded={left}
      onclick={() => togglePanel('left')}
    >
      <PanelLeft size={18} />
    </button>
    <div class="row project-title">
      <h1 class="title single" title={p.title}>{p.title}</h1>
      <button bind:this={settingsButton} class="icon" aria-haspopup="dialog" aria-label={m.editor_project_settings()}
        title={m.editor_project_settings()} onclick={() => openSaved('settings')}>
        <Settings size={18} />
      </button>
    </div>
    <span
      class="save-state"
      class:warning={!!saveIssue || !online}
      role="status"
      aria-label={!online && !saveIssue ? m.editor_reconnecting() : saveStatus}
      title={saveIssue || (!online ? m.editor_reconnecting_live() : saveStatus)}
    >
      {#if saveIssue || !online}<AlertCircle
          size={14}
        />{:else if pending || writingInfo || drafts.size}<Clock3 size={14} />{:else}<Check size={15} />{/if}
      <span>{!online && !saveIssue ? m.editor_reconnecting() : saveStatus}</span>
    </span>
    <div class="spacer"></div>
    <button class="icon asset-trigger" aria-label={m.asset_title()} title={m.asset_title()} aria-haspopup="dialog" onclick={() => openAssets()}>
      <FolderOpen size={18} />
    </button>
    {#if pendingReviews}
      <button
        class="review"
        aria-label={m.editor_review()}
        title={m.editor_review()}
        onclick={() => (modal = 'review')}
      >
        <span class="review-label">{m.editor_proposals({ count: pendingReviews })}</span>
        <span class="review-count"><FileDiff size={16} />{pendingReviews}</span>
      </button>
    {/if}
    <button
      class="icon"
      aria-label={m.editor_history()}
      title={m.editor_history()}
      onclick={() => openSaved('history')}
    >
      <HistoryIcon size={18} />
    </button>
    <button
      class="save"
      onclick={saveProject}
      title={m.editor_save_shortcut()}
      aria-label={m.editor_save()}
      disabled={pending > 0 && !writingInfo}
    >
      <Save size={16} /><span>{m.editor_save()}</span>
    </button>
    <button
      class="primary"
      title={m.editor_export()}
      aria-label={m.editor_export()}
      onclick={() => openSaved('export')}
    >
      <ArrowDownToLine size={16} /><span>{m.editor_export()}</span>
    </button>
    <button
      class="icon panelToggle"
      title={m.editor_slide_info()}
      aria-label={m.editor_slide_info()}
      aria-expanded={right}
      onclick={() => togglePanel('right')}
    >
      <PanelRight size={18} />
    </button>
  </header>
  <div class="body">
    {#if left}
      <aside aria-label={m.editor_slide_contents()} class="left">
        <div class="row panelHead">
          <button
            class="group"
            onclick={() => (modal = 'groups')}
            aria-label={m.editor_manage_groups()}
            title={m.editor_manage_groups()}
          >
            <span class="single">{activeGroup?.name ?? m.editor_group()}</span><ChevronDown size={15} />
          </button>
        </div>
        <SlideRail
          {groupLayout}
          project={display}
          remove={detach}
          context={(anchor, key) => slideMenu.open(anchor, key)}
          openLibrary={() => (modal = 'library')}
          {cards}
          current={id}
          {selecting}
          selected={selectedSet}
          busy={pending > 0}
          choose={(pageId, shift) => (shift ? board.toggleSelection(pageId) : focus(pageId))}
          preview={previewRail}
          commit={commitRail}
          add={(index) => send('add_page', { index }, p.revision)}
        />
      </aside>
    {/if}
    <main>
      <Board
        groupLayout={boardRegions}
        railPreviewId={railEdit?.pageId}
        bind:this={board}
        bind:focused
        context={(anchor, key) => slideMenu.open(anchor, key)}
        bind:selecting
        bind:selectedIds
        project={boardProject}
        {detach}
        {transfer}
        selected={id}
        {select}
        slide={preview}
        {previewSources}
        onFilesDragOver={assetDragOver}
        onFilesDrop={assetDrop}
        inline={p.type === 'resume'
          ? {
              editText,
              save: saveProject,
              edits: drafts.get(id)?.edits,
              savedTextVersion,
              saving: writingInfo === id
            }
          : undefined}
        {link}
        position={(pageId, x, y) => send('move_page', { pageId, x, y })}
        positions={(positions, revision) => send('move_pages', { positions }, revision)}
        {switchGroup}
        stackAction={(name, args) => send(name, args)}
        insertIntoGroup={async ({ groupId, ...args }) => {
          try {
            const result = (await write('insert_pages_into_sequence', {
              sequenceId: groupId,
              ...args
            })) as Project & {
              insertion: { inserted: string[]; skipped: string[] }
            }
            flash(
              m.editor_inserted({
                inserted: result.insertion.inserted.length,
                skipped: result.insertion.skipped.length
              })
            )
          } catch (e) {
            flash((e as Error).message)
          }
        }}
        arrange={async (revision, positions) => {
          await write('move_pages', { positions }, revision)
        }}
      />
      {#if previewError}<p class="preview-error" role="alert">
          {m.editor_preview_error({ error: previewError })}
        </p>{/if}
    </main>
    {#if right}
      <aside aria-label={m.editor_page_info()} class="right">
        <button class="icon close-info" aria-label={m.editor_close_info()} onclick={() => (right = false)}>
          <X size={16} />
        </button>
        {#if preview?.id === id && selected}
          <Info
            slide={preview}
            draft={drafts.get(id)}
            update={editInfo}
            save={() => flushInfo()}
            saving={writingInfo === id}
          />
        {/if}
      </aside>
    {/if}
  </div>
</div>
<SlideMenu bind:this={slideMenu} project={p} {toggle} {erase} busy={pending > 0} />
{#if modal === 'settings'}
  <ProjectSettings project={p} pageId={id} {selectedIds} close={closeProjectSettings} {write} />
{:else if modal === 'assets'}
  <Dialog title={m.asset_title()} width={570} close={closeAssets}>
    <AssetManager projectId={p.id} {droppedFiles} dragging={filesDragging} applyAsset={applyPageAsset} />
  </Dialog>
{:else if modal}<Actions {modal} {p} {id} {write} select={focus} close={() => (modal = '')} {flash} />{/if}
{#if filesDragging && !modal}<div class="file-drop-feedback" role="status"><span>{m.asset_drop_files()}</span></div>{/if}
{#if toast}<div role="status" class="toast">{toast}</div>{/if}

<style>
  .file-drop-feedback {
    position: fixed;
    z-index: 12;
    inset: 8px;
    display: grid;
    place-items: center;
    border: 2px dashed var(--accent);
    border-radius: 14px;
    background: #eaf4ff42;
    pointer-events: none;
  }
  .file-drop-feedback span {
    border-radius: 10px;
    background: white;
    padding: 10px 14px;
    box-shadow: 0 2px 14px #0f172a1a;
  }
  .workspace {
    height: 100dvh;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    overflow: hidden;
  }
  header {
    height: 65px;
    padding: 0 16px 0 12px;
    gap: 5px;
  }
  .panelToggle[aria-expanded='true'] {
    background: #f1f1f4;
  }
  .project-title {
    min-width: 0;
    gap: 4px;
  }
  .project-title .icon {
    flex: none;
  }
  .title {
    font-size: 16px;
    font-weight: 650;
    letter-spacing: -0.04em;
  }
  .save {
    color: white;
    background: var(--green);
    font-weight: 600;
    gap: 6px;
  }
  .save:not(:disabled):hover {
    background: #056a43;
  }
  .save-state {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: #74747e;
    white-space: nowrap;
  }
  .save-state.warning {
    color: #a24613;
  }
  .review-count {
    display: none;
  }
  .primary {
    min-height: 36px;
    padding: 0 14px;
    margin: 0 8px;
  }
  .body {
    display: flex;
    position: relative;
    min-width: 0;
    min-height: 0;
  }
  aside {
    width: clamp(194px, 17vw, 252px);
    background: white;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding-bottom: 12px;
    flex-shrink: 0;
  }
  .right {
    position: relative;
    width: clamp(264px, 22vw, 316px);
    overflow: auto;
    padding-top: 12px;
  }
  .close-info {
    position: absolute;
    top: 8px;
    right: 10px;
    color: var(--muted);
  }
  .preview-error {
    padding: 8px 12px;
    color: #a13220;
    background: #fff1ee;
    overflow-wrap: anywhere;
  }
  .panelHead {
    height: 46px;
    flex: none;
    padding: 0 13px 4px 16px;
  }
  .group {
    min-width: 0;
    justify-content: start;
    font-weight: 630;
    padding: 0 5px;
  }
  main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    flex: 1;
    min-width: 0;
    background: #f7f7f9;
    border-radius: 15px 15px 0 0;
    overflow: hidden;
  }
  @media (max-width: 940px) {
    header:has(.review) .save-state > span {
      display: none;
    }
    header {
      gap: 2px;
      padding: 0 10px;
      height: 58px;
    }
    .primary {
      margin: 0 5px;
    }
    .left {
      width: 172px;
    }
    .panelHead {
      padding-left: 12px;
      padding-right: 9px;
    }
  }
  @media (max-width: 650px) {
    aside {
      position: absolute;
      top: 0;
      bottom: 0;
      z-index: 2;
      box-shadow: 0 14px 20px #13132412;
    }
    .left {
      width: 205px;
      left: 0;
    }
    .right {
      position: absolute;
      right: 0;
      width: min(77vw, 288px);
    }
    header {
      gap: 0;
      padding-inline: 5px;
    }
    .title {
      font-size: 14px;
      padding-inline: 6px;
    }
    .primary {
      padding: 0 10px;
      margin-inline: 3px;
    }
    .primary span {
      display: none;
    }
    .save {
      min-width: 36px;
      padding: 0;
    }
    .asset-trigger { min-width: 32px; width: 32px; }
    .save-state > span,
    .review-label,
    .save span {
      display: none;
    }
    .review {
      min-width: 36px;
      padding-inline: 4px;
    }
    .review-count {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }
  }
  @media (max-width: 380px) {
    header .icon, header .save, header .primary { min-inline-size: 30px; padding-inline: 0; }
    header .asset-trigger { inline-size: 30px; }
    .save-state:not(.warning) { display: none; }
    .title { padding-inline: 3px; }
  }
</style>
