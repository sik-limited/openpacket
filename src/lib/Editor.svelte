<script lang="ts">
  import { page as routePage } from '$app/state'
  import { workspaceFromUrl, workspaceUrl } from '#lib/workspace-url.ts'
  import { m } from '#lib/paraglide/messages.js'
  import { beforeNavigate, goto } from '$app/navigation'
  import { onMount, untrack, tick } from 'svelte'
  import {
    Settings,
    Search,
    ChevronLeft,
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
  import type { Project, Slide, Card, SubmissionComposition } from './types'
  import type { Name } from './tools'
  import { api, projectApi, connect, shareEditor } from './client'
  import { projectRegions } from './domains/sequences/group-regions'
  import { assertGroupOrder, followOrder, insertionRange } from './domains/sequences/group-order'
  import { reorder } from '@atlaskit/pragmatic-drag-and-drop/utils/reorder'
  import SlideMenu from './domains/sequences/ui/SlideMenu.svelte'
  import type { RailEdit } from './domains/sequences/rail-drop'
  import type { ExportTarget } from './domains/delivery/export-target'
  import SlideRail from './domains/sequences/ui/SlideRail.svelte'
  import SubmissionRail from './domains/sequences/ui/SubmissionRail.svelte'
  import {
    compositionCopyName,
    submissionRoutes,
    resolveComposition,
    toggleCompositionPages,
    type CompositionDraft
  } from './domains/sequences/submission-routes'
  import { transferGroupPage, type GroupDrop } from './domains/board/model/group-transfer'
  import { PreviewSources, previewRequest } from './domains/board/preview-sources'
  import Board from './Board.svelte'
  import Dialog from './Dialog.svelte'
  import { applyFontOperation, insertMediaOperation, type ProjectAsset } from './domains/library/asset-snippets'
  import Info, { type InfoDraft } from './Info.svelte'
  import type { CanvasOperation, CanvasSession } from './karma/canvas-operations'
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
  type PageDraft = InfoDraft & { operations?: CanvasOperation[] }
  const drafts = new SvelteMap<string, PageDraft>()
  let savedInlineVersion = $state<number>()
  let writingInfo = $state('')
  let saveIssue = $state('')
  let autosave: ReturnType<typeof setTimeout>
  let infoTask: Promise<boolean> | undefined
  let compositionDraft = $state<CompositionDraft>()
  const saveStatus = $derived(
    saveIssue
      ? m.editor_unsaved()
      : pending || writingInfo
        ? m.editor_saving()
        : drafts.size || compositionDraft
          ? m.editor_save_pending()
          : m.editor_autosaved()
  )
  let cards = $derived(new Map(p.pages.map((c) => [c.id, c])))
  let selected = $derived(cards.get(id)!)
  const inline = $derived(focused ? editSlide(id) : undefined)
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
  function commitRail(edit: RailEdit) {
    if (pending || optimistic || edit.draft.revision !== p.revision) return
    railPreview = undefined
    if (edit.name === 'transfer_group_page') return transfer(edit.args, edit.draft)
    return commitOrder(edit.draft, edit.name, { ...edit.args })
  }
  async function commitOrder(draft: Project, name: Name, args: Record<string, unknown>) {
    optimistic = draft
    try {
      await write(name, args, draft.revision)
    } catch (error) {
      flash((error as Error).message)
    } finally {
      optimistic = undefined
    }
  }
  let activeGroup = $derived(display.slideGroups.find((s) => s.id === display.activeGroupId))
  const libraryLabel = [m.editor_all_slides(), m.gallery_wiki_search(), m.editor_manage_groups()].join(' · ')
  const views = ['slides', 'submissions'] as const
  type View = (typeof views)[number]
  let view = $state<View>('slides')
  const composing = $derived(view === 'submissions')
  let routeId = $state<string>()
  let expandedRoute = $state<string>()
  let compositionRevision = 0
  let compositionInput = $state<HTMLInputElement>()
  const picking = $derived(composing && !!compositionDraft)
  const routes = $derived(submissionRoutes(display))
  const currentRoute = $derived(!composing ? undefined : compositionDraft
    ? resolveComposition(p, compositionDraft)
    : routes.find((item) => item.id === routeId) ??
      routes.find((item) => p.activeGroupId && item.groupIds[0] === p.activeGroupId) ?? routes[0])
  // Export follows what is picked: several selected slides in board order, else the slide or
  // the group clicked last, a group in its own order.
  let exportScope = $state<'group' | 'slide'>(untrack(() => initial.type === 'resume' ? 'slide' : 'group'))
  const exportTarget = $derived.by((): ExportTarget => {
    const title = (key: string) => cards.get(key)?.title || p.title
    const routePages = new Set(currentRoute?.order)
    const picked = selectedIds.filter((key) => cards.has(key))
    if (picked.length > 1) {
      const rank = new Map<string, number>()
      for (const key of [
        ...(currentRoute?.order ?? []),
        ...p.order,
        ...p.slideGroups.flatMap((group) => group.order),
        ...p.pages.map((card) => card.id)
      ])
        if (!rank.has(key)) rank.set(key, rank.size)
      return {
        pageIds: picked.sort((a, b) => rank.get(a)! - rank.get(b)!),
        compositionId: picked.every((key) => routePages.has(key)) ? currentRoute?.id : undefined,
        label: m.export_target_selection(),
        name: p.title
      }
    }
    const one = picked[0] ?? (exportScope === 'slide' ? id : undefined)
    if (one && cards.has(one))
      return {
        pageIds: [one],
        compositionId: routePages.has(one) ? currentRoute?.id : undefined,
        label: title(one),
        name: title(one)
      }
    const name = currentRoute?.name ?? activeGroup?.name ?? m.editor_default_composition()
    return { pageIds: currentRoute?.order ?? p.order, compositionId: currentRoute?.id, group: true, label: name, name }
  })

  function changeView(next: View) {
    if (view === next) return
    board.cancelMove()
    board.stopSelecting()
    view = next
    exportScope = 'group'
    if (next === 'submissions' && compositionDraft && focused) board.fit()
  }

  function tabKey(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const other = composing ? 'slides' : 'submissions'
    const next = event.key === 'Home' ? 'slides' : event.key === 'End' ? 'submissions' : other
    changeView(next)
    document.getElementById('tab-' + next)?.focus()
  }

  function selectExportGroup() {
    board.stopSelecting()
    exportScope = 'group'
  }
  function toggleRoute(key: string) {
    selectExportGroup()
    expandedRoute = expandedRoute === key ? undefined : key
    routeId = key
  }
  async function changeComposition(key: string, action: 'duplicate' | 'delete') {
    if (pending || compositionDraft) return
    const existing = p.compositions ?? []
    const index = existing.findIndex((item) => item.id === key)
    if (index < 0) return
    const compositions: (Omit<SubmissionComposition, 'id'> & { id?: string })[] = existing.slice()
    if (action === 'duplicate') {
      const { name, job, groupIds, pageIds } = existing[index]
      compositions.splice(index + 1, 0, { name: compositionCopyName(name, existing), job, groupIds, pageIds })
    } else {
      compositions.splice(index, 1)
    }
    const active = currentRoute?.id
    try {
      const next = await write('set_compositions', { compositions }, p.revision)
      if (action === 'duplicate') {
        selectExportGroup()
        routeId = expandedRoute = next.compositions?.[index + 1]?.id
      } else {
        if (active === key && (!routeId || routeId === key)) {
          selectExportGroup()
          routeId = (compositions[index] ?? compositions[index - 1])?.id
        }
        if (expandedRoute === key) expandedRoute = undefined
      }
    } catch (error) {
      flash((error as Error).message)
    }
  }
  async function editComposition(key?: string) {
    if (!(await flushInfo())) return
    await queue
    const item = routes.find((item) => item.id === key)
    if (key && !item) return
    board.cancelMove()
    board.stopSelecting()
    if (focused) board.fit()
    compositionRevision = p.revision
    compositionDraft = {
      id: item?.id ?? '', name: item?.name ?? '', job: item?.job ?? '',
      pageIds: item?.order.slice() ?? [], groupIds: item?.groupIds.slice() ?? []
    }
    if (item && innerWidth <= 650) left = false
    await tick()
    if (!item) compositionInput?.focus()
  }
  function cancelComposition() {
    board.cancelMove()
    board.stopSelecting()
    compositionDraft = undefined
  }
  function pickPages(ids: string[], groupId?: string) {
    if (!compositionDraft || pending || !ids.length) return
    compositionDraft = toggleCompositionPages(p, compositionDraft, ids, groupId)
    if (compositionDraft.pageIds.includes(ids[0])) void select(ids[0])
  }
  function reorderComposition(pageId: string, to: number) {
    const route = currentRoute
    if (!route || pending || optimistic) return
    const list = route.order
    const startIndex = list.indexOf(pageId)
    if (startIndex < 0 || startIndex === to || to < 0 || to >= list.length) return
    const pageIds = reorder({ list, startIndex, finishIndex: to })
    if (compositionDraft) {
      compositionDraft.pageIds = pageIds
      void select(pageId)
      return
    }
    const compositions = p.compositions?.map((item) => item.id === route.id ? { ...item, pageIds } : item)
    if (compositions) void commitOrder({ ...p, compositions }, 'set_compositions', { compositions })
  }
  async function saveComposition() {
    if (!compositionDraft || pending) return
    const { id: key, name, job, groupIds, pageIds } = compositionDraft
    if (!name.trim() || !pageIds.length) {
      left = true
      await tick()
      if (!name.trim()) compositionInput?.focus()
      else flash(m.editor_pick_pages())
      return
    }
    const existing = p.compositions ?? []
    const index = key ? existing.findIndex((item) => item.id === key) : existing.length
    if (index < 0) return flash(m.editor_project_changed())
    const natural = resolveComposition(p, { id: key, name, job, groupIds }).order
    const custom = natural.length !== pageIds.length || natural.some((id, i) => id !== pageIds[i])
    const item = { name: name.trim(), job: job.trim(), groupIds: [...groupIds], ...(custom && {pageIds: [...pageIds]}) }
    const payload = key
      ? existing.map((entry) => entry.id === key ? { id: key, ...item } : entry)
      : [...existing, item]
    try {
      const next = await write('set_compositions', { compositions: payload }, compositionRevision)
      selectExportGroup()
      routeId = expandedRoute = next.compositions?.[index]?.id
      cancelComposition()
      flash(m.editor_saved())
    } catch (e) {
      flash((e as Error).message)
    }
  }
  const pendingReviews = $derived(p.proposals?.filter((proposal) => !proposal.applied).length ?? 0)
  let t: ReturnType<typeof setTimeout>
  function flash(msg: string) {
    toast = msg
    clearTimeout(t)
    t = setTimeout(() => (toast = ''), 3000)
  }
  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id)
      flash(m.editor_id_copied())
    } catch {
      flash(m.editor_id_copy_failed())
    }
  }

  let boardGroupTarget: string | undefined
  async function switchGroup(groupId: string) {
    if (picking) {
      pickPages(p.slideGroups.find((group) => group.id === groupId)?.order ?? [], groupId)
      return
    }
    if (composing) {
      const first = currentRoute?.sections.find((section) => section.id === groupId)?.order[0] ?? p.slideGroups.find((group) => group.id === groupId)?.order[0]
      if (first) await focus(first)
      exportScope = 'group'
      return
    }
    selectExportGroup()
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
    untrack(() => previewSources.load(request, controller.signal, true))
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
          // Opening a group puts the cursor on a slide, but what was picked is the group.
          selectExportGroup()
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
    exportScope = 'slide'
    await tick()
    document.getElementById((composing ? 'submission-slide-' : 'slide-') + i)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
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
  const navigationOrder = $derived.by(() => {
    if (currentRoute) return currentRoute.order
    if (p.order.includes(id)) return p.order
    // The rail also exposes inactive groups and loose slides outside the active sequence.
    const group = p.slideGroups.find((g) => g.order.includes(id))
    if (group) return group.order
    const assigned = new Set([...p.order, ...p.slideGroups.flatMap((g) => g.order)])
    return p.pages.filter((c) => !c.archived && !assigned.has(c.id)).map((c) => c.id)
  })
  function editSlide(pageId: string): CanvasSession {
    const index = navigationOrder.indexOf(pageId)
    const previous = navigationOrder[index - 1]
    const next = index >= 0 ? navigationOrder[index + 1] : undefined
    const draft = drafts.get(pageId)
    return {
      commit: (...operations) => editElements(pageId, operations),
      exit: () => board.fit(),
      previous: previous ? () => focus(previous) : undefined,
      next: next ? () => focus(next) : undefined,
      save: saveProject,
      step,
      operations: draft?.version === preview?.version ? draft?.operations : undefined,
      savedVersion: savedInlineVersion,
      saving: writingInfo === pageId
    }
  }
  let writingOperations = 0
  function editElements(pageId: string, changes: CanvasOperation[]) {
    const draft = drafts.get(pageId)
    if (preview?.id !== pageId || ((draft ?? preview).version !== cards.get(pageId)?.version && writingInfo !== pageId)) return false
    const { version, title, notes } = draft ?? preview
    const operations = [...(draft?.operations ?? [])]
    // Canvas selectors depend on structure and ids. Merge repeated group nudges
    // only within the trailing style run, leaving any in-flight prefix intact.
    const boundary = writingInfo === pageId ? writingOperations : 0
    const styles = new Map<string, number>()
    for (let i = operations.length - 1; i >= boundary; i--) {
      const op = operations[i]
      if (op.op !== 'set_style') break
      styles.set(op.selector, i)
    }
    for (const change of changes) {
      if (change.op === 'set_style') {
        const i = styles.get(change.selector)
        if (i !== undefined) {
          const prev = operations[i]
          if (prev.op === 'set_style') {
            operations[i] = { ...change, style: { ...prev.style, ...change.style } }
            continue
          }
        }
        styles.set(change.selector, operations.length)
      } else {
        styles.clear()
        const last = operations.at(-1)
        if (operations.length > boundary && change.op === 'set_html' && last?.op === 'set_html' &&
          last.selector === change.selector) operations.pop()
      }
      operations.push(change)
    }
    updateDraft(pageId, { version, title, notes, operations })
    return true
  }
  function editInfo(value?: InfoDraft) {
    const draft = drafts.get(id)
    if (!draft?.operations?.length || draft.version !== selected.version) return updateDraft(id, value)
    const info = value ?? preview
    if (!info) return
    const { version, title, notes } = info
    updateDraft(id, { ...draft, version, title, notes })
  }
  function updateDraft(pageId: string, draft?: PageDraft) {
    if (draft) drafts.set(pageId, draft)
    else drafts.delete(pageId)
    saveIssue = ''
    scheduleAutosave()
  }
  function scheduleAutosave() {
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
      const operations = draft.operations?.slice(0, 100) ?? []
      writingOperations = operations.length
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
          operations: operations.length ? operations : undefined
        })
        const version = next.pages.find((card) => card.id === pageId)!.version
        if (operations.length) savedInlineVersion = version
        if (preview?.id === pageId && preview.version === draft.version)
          preview = { ...preview, title, notes: draft.notes, version, presentationRevision: next.revision }
        // A newer keystroke during the request belongs to the version we just wrote.
        const latest = drafts.get(pageId)
        if (latest === draft && operations.length === (draft.operations?.length ?? 0)) drafts.delete(pageId)
        else if (latest && latest.version === draft.version) {
          drafts.set(pageId, { ...latest, version, operations: latest.operations?.slice(operations.length) })
          // A capped batch may leave operations with no new input to trigger the next save.
          if (latest === draft && !manual) scheduleAutosave()
        }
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

  async function erase(pageIds: string[]) {
    if (!pageIds.length || !(await flushInfo())) return
    try {
      // Several slides leave in one revision, so a single undo restores them all.
      await write('delete_page', pageIds.length === 1 ? { pageId: pageIds[0] } : { pageIds }, p.revision)
      flash(pageIds.length === 1 ? m.editor_slide_deleted() : m.editor_slides_deleted({ count: pageIds.length }))
    } catch (error) {
      flash((error as Error).message)
    }
  }
  async function step(direction: 'undo' | 'redo') {
    if (board.cancelMove() || !(await flushInfo())) return
    await send(direction)
  }
  async function saveProject() {
    if (picking) return saveComposition()
    if (await flushInfo()) await send('save_project')
  }

  async function openSaved(name: 'history' | 'export' | 'settings' | 'library') {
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
    if (willUnload || !to) return
    if (compositionDraft) {
      cancel()
      changeView('submissions')
      left = true
      flash(m.editor_save_pending())
      return
    }
    if (!drafts.size && !pending) return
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
    if (currentRoute && e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key) &&
        e.target instanceof HTMLElement && e.target.id.startsWith('submission-slide-')) {
      e.preventDefault()
      const pageId = e.target.id.slice('submission-slide-'.length)
      reorderComposition(pageId, currentRoute.order.indexOf(pageId) + (e.key === 'ArrowUp' ? -1 : 1))
      return
    }
    if (picking) {
      if (e.key === 'Escape' && !pending) {
        e.preventDefault()
        cancelComposition()
      } else if (e.code === 'Space' && !command && !e.altKey) {
        board.hand(true)
        if (!(e.target instanceof HTMLElement && e.target.closest('button'))) e.preventDefault()
      }
      return
    }
    if (composing && (e.key === 'Delete' || e.key === 'Backspace' || e.altKey)) return
    if (e.key !== 'Escape' && e.target instanceof HTMLElement && e.target.closest('[role="tablist"]')) return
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
      if (inline && !e.altKey) {
        if (dir === 1) inline.next?.()
        else inline.previous?.()
        return
      }
      const order = currentRoute?.order ?? p.order
      const index = order.indexOf(id)
      if (order[index + dir]) {
        if (e.altKey && index !== -1) move(id, index + dir)
        else focus(order[index + dir])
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
    if (drafts.size || pending || compositionDraft) event.preventDefault()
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
      disabled={picking || currentRoute?.order.length === 0}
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
      <aside aria-label={composing ? m.editor_submissions_tab() : m.editor_slide_contents()} class="left">
        {#snippet outline(order?: string[])}
          <SlideRail
            railImage={previewSources.thumbnails.railImage}
            submission={order ? { order, reorder: reorderComposition } : undefined}
            {groupLayout}
            project={display}
            remove={detach}
            context={(anchor, key, copyOnly) => slideMenu.open(anchor, key, { copyOnly })}
            {cards}
            current={id}
            {selecting}
            selected={selectedSet}
            busy={pending > 0}
            choose={(pageId, shift) => {
              if (order && picking) {
                void select(pageId)
                board.locate(pageId)
                if (innerWidth <= 650) left = false
              } else if (!order && shift) board.toggleSelection(pageId)
              else void focus(pageId)
            }}
            preview={previewRail}
            commit={commitRail}
            add={(index) => send('add_page', { index }, p.revision)}
          />
        {/snippet}
        <div class="row panelHead">
          <div class="segment" role="tablist" aria-label={m.editor_contents()}>
            {#each views as tab}
              <button
                role="tab"
                id={'tab-' + tab}
                aria-controls={'panel-' + tab}
                aria-selected={view === tab}
                tabindex={view === tab ? 0 : -1}
                onkeydown={tabKey}
                onclick={() => changeView(tab)}
              >
                {tab === 'slides' ? m.editor_slides_tab() : m.editor_submissions_tab()}
              </button>
            {/each}
          </div>
          {#if !composing}
            <button
              class="icon"
              aria-label={libraryLabel}
              title={libraryLabel}
              aria-haspopup="dialog"
              onclick={() => openSaved('library')}
            >
              <Search size={16} />
            </button>
          {/if}
        </div>
        <div id="panel-submissions" role="tabpanel" aria-labelledby="tab-submissions" hidden={!composing}>
          {#if composing && compositionDraft}
            <div class="composition-head">
              <input bind:this={compositionInput} aria-label={m.editor_composition_name()} maxlength="140"
                bind:value={compositionDraft.name} placeholder={m.editor_composition_name()} disabled={pending > 0} />
            </div>
            {@render outline(compositionDraft.pageIds)}
          {:else if composing}
            <SubmissionRail
              {routes}
              {outline}
              active={currentRoute?.id}
              expanded={expandedRoute}
              toggle={toggleRoute}
              edit={editComposition}
              change={changeComposition}
              busy={pending > 0}
            />
          {/if}
        </div>
        <div id="panel-slides" role="tabpanel" aria-labelledby="tab-slides" hidden={composing}>
          {@render outline()}
        </div>
      </aside>
    {/if}
    <main>
      {#snippet pickActions()}
        <span class="pick-count" aria-live="polite">
          {compositionDraft?.pageIds.length ? m.editor_selection_count({ count: compositionDraft.pageIds.length }) : m.editor_pick_pages()}
        </span>
        <button class="pick-cancel" disabled={pending > 0} onclick={cancelComposition}>{m.editor_cancel()}</button>
        <button class="pick-done" disabled={pending > 0 || !compositionDraft?.pageIds.length} onclick={saveComposition}>{m.editor_finish_composition()}</button>
      {/snippet}
      <Board
        pickPages={picking ? pickPages : undefined}
        pickActions={picking ? pickActions : undefined}
        route={currentRoute}
        groupLayout={boardRegions}
        railPreviewId={railEdit?.pageId}
        bind:this={board}
        {copyId}
        bind:focused
        context={(anchor, key, layout) =>
          slideMenu.open(anchor, key, {
            layout,
            // A right click inside a multi-slide selection acts on the whole selection.
            selection: selecting && selectedIds.length > 1 && selectedSet.has(key) ? [...selectedIds] : undefined
          })}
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
        {inline}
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
<SlideMenu {copyId} bind:this={slideMenu} project={p} {toggle} {erase} busy={pending > 0} />
{#snippet unavailable(error: unknown)}
  <Dialog title={m.app_request_failed()} close={() => (modal === 'assets' ? closeAssets() : (modal = ''))}>
    <p>{error instanceof Error ? error.message : String(error)}</p>
  </Dialog>
{/snippet}
{#if modal === 'settings'}
  {#await import('./ProjectSettings.svelte') then { default: ProjectSettings }}
    <ProjectSettings project={p} pageId={id} {selectedIds} close={closeProjectSettings} {write} />
  {:catch error}
    {@render unavailable(error)}
  {/await}
{:else if modal === 'assets'}
  {#await import('./domains/library/ui/AssetManager.svelte') then { default: AssetManager }}
    <Dialog title={m.asset_title()} width={570} close={closeAssets}>
      <AssetManager projectId={p.id} {droppedFiles} dragging={filesDragging} applyAsset={applyPageAsset} />
    </Dialog>
  {:catch error}
    {@render unavailable(error)}
  {/await}
{:else if modal}
  {#await import('./Actions.svelte') then { default: Actions }}
    <Actions {modal} {exportTarget} groups={() => (modal = 'groups')} {p} {id} {write} select={focus} close={() => (modal = '')} {flash} />
  {:catch error}
    {@render unavailable(error)}
  {/await}
{/if}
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
  .composition-head {
    margin: 4px 10px 0;
  }
  .composition-head input { font-size: 13px; font-weight: 650; padding: 9px; }
  .pick-count { color: var(--green); padding: 0 7px; white-space: normal; }
  .pick-cancel, .pick-done { font-size: 13px; min-height: 32px; padding: 0 9px; }
  .pick-done { background: var(--green); color: white; }
  .pick-done:not(:disabled):hover { background: #08613e; }
  .panelHead {
    min-height: 46px;
    flex: none;
    padding: 0 12px 4px;
    gap: 3px;
  }
  .panelHead .segment {
    flex: 1;
    min-width: 0;
  }
  .segment button {
    flex: 1 1 auto;
    min-width: 0;
    padding: 4px 3px;
    font-size: 12px;
    color: #62636e;
    white-space: normal;
    word-break: keep-all;
    overflow-wrap: anywhere;
  }
  .segment button[aria-selected='true'] {
    color: var(--accent);
    font-weight: 620;
  }
  .left:lang(es) {
    min-width: 208px;
  }
  [role='tabpanel']:not([hidden]) {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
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
      padding-inline: 8px;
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
