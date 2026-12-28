<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { ChevronLeft, ChevronRight, Copy, LayoutGrid } from '@lucide/svelte'
  import {
    transferGroupPage,
    insertionAt,
    verticalLane,
    type GroupDrop
  } from './domains/board/model/group-transfer'
  import { BoardMotion } from './domains/board/model/board-motion'
  import { onMount, tick, untrack, type Snippet } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import type { MenuAction } from './ui/ContextMenu.svelte'
  import { contextTrigger, type MenuAnchor } from './ui/context-trigger'
  import { groupRegions, type ProjectRegions } from './domains/sequences/group-regions'
  import { groupFrames, groupFrameHeaderHeight, sameFrames, type GroupFrame } from './domains/board/model/group-frames'
  import { fitSlideCaption, slideCaptionSpace } from './domains/board/model/slide-captions'
  import type { SubmissionRoute } from './domains/sequences/submission-routes'
  import GroupLabels from './domains/board/ui/GroupLabels.svelte'
  import BoardZoom from './domains/board/ui/BoardZoom.svelte'
  import BoardTools, { type Arrangement, type StackAction } from './domains/board/ui/BoardTools.svelte'
  import Preview from './Preview.svelte'
  import type { CanvasSession } from './karma/canvas-operations'
  import { provideOutsidePress } from './karma/canvas-outside'
  import CanvasSlidePreview from './CanvasSlidePreview.svelte'
  import { sameGroupMembership, selectionPositions } from './domains/board/model/selection-layout'
  import type { ApplyLayout } from './domains/board/model/elk-layout'
  import { artboardSize, getPageFormat, thumbnailSize } from './page-format'
  import type { Project, Card, Slide } from './types'
  import { BoardThumbnails } from './domains/board/board-thumbnails'
  import { previewRequest, type PreviewSources, type PresentationSlide, type PreviewRequest } from './domains/board/preview-sources'
  import { drawSubmissionPath, submissionPath } from './domains/board/model/submission-path'
  import { submissionEdges } from './domains/board/model/group-edges'
  let {
    project,
    route,
    pickPages,
    pickActions,
    groupLayout,
    railPreviewId,
    selected,
    focused = $bindable(false),
    selecting = $bindable(false),
    selectedIds = $bindable([]),
    select,
    copyId,
    context,
    slide,
    previewSources,
    inline,
    onFilesDragOver,
    onFilesDrop,
    arrange,
    position,
    positions,
    stackAction,
    detach,
    transfer,
    switchGroup,
    insertIntoGroup,
    link
  }: {
    project: Project
    route?: SubmissionRoute
    pickPages?: (ids: string[], groupId?: string) => void
    pickActions?: Snippet
    groupLayout: ProjectRegions
    railPreviewId?: string
    selected: string
    focused?: boolean
    selecting?: boolean
    selectedIds?: string[]
    select: (id: string) => void
    copyId: (id: string) => void
    context: (anchor: MenuAnchor, id: string, layout?: MenuAction) => void
    slide?: Slide & Card & { presentationRevision?: number }
    previewSources: PreviewSources
    inline?: CanvasSession
    onFilesDragOver?: (event: DragEvent) => void
    onFilesDrop?: (event: DragEvent) => void
    arrange: ApplyLayout
    position: (id: string, x: number, y: number) => Promise<void>
    positions: (items: { pageId: string; x: number; y: number }[], revision?: number) => Promise<void>
    detach: (id: string, position: { x: number; y: number }) => Promise<void>
    transfer: (drop: GroupDrop, draft: Project) => Promise<void>
    switchGroup: (id: string) => void
    stackAction: StackAction
    insertIntoGroup: (args: { groupId: string | null; pageIds: string[]; index: number }) => Promise<void>
    link: (a: string, b: string) => void
  } = $props()
  let canvas: HTMLCanvasElement, host: HTMLDivElement
  // A press on the board around a focused slide clears its element selection.
  const pressOutside = provideOutsidePress()
  let tools = $state<BoardTools>()
  const maxZoom = 12
  const maxOverviewZoom = 1.2
  let zoom = $state(1),
    x = 0,
    y = 0,
    w = $state(0),
    h = $state(0),
    raf = 0,
    alive = false
  let flow = $state(true)
  let showNames = $state(false)
  let spaceHeld = false
  const captionHeight = $derived(showNames && zoom >= 0.11 ? 20 : 0)
  let autoFit = true
  let previewWidth = $state(0)
  // Keep the latest local drop visible until its write settles, including through SSE echoes.
  const pendingDrops = new Map<string, Card>()
  let anchorId: string | undefined
  export function stopSelecting() {
    anchorId = undefined
    selecting = false
    selectedIds = []
  }
  function membersOf(id: string) {
    return collapsedStacks.find((stack) => stack.pageIds.includes(id))?.pageIds ?? [id]
  }
  export function toggleSelection(id: string) {
    if (!pageIds.has(id)) return
    if (focused) fit()
    const ids = new Set(selectedIds)
    if (anchorId && anchorId === selected && !membersOf(id).includes(anchorId))
      for (const member of membersOf(anchorId)) ids.add(member)
    anchorId = undefined
    const members = membersOf(id)
    const remove = members.every((i) => ids.has(i))
    for (const i of members) {
      if (remove) ids.delete(i)
      else ids.add(i)
    }
    selectedIds = [...ids]
    selecting = ids.size > 0
  }
  const { pageIds, collapsedStacks, representatives } = $derived(groupLayout)
  $effect(() => {
    const keep = selectedIds.filter((id) => pageIds.has(id))
    if (keep.length !== selectedIds.length) {
      selectedIds = keep
      if (!keep.length) selecting = false
    }
  })
  function persist(cards: Card[], revision?: number) {
    if (!cards.length) return
    for (const c of cards) pendingDrops.set(c.id, c)
    const request =
      cards.length === 1 && revision === undefined
        ? position(cards[0].id, cards[0].x, cards[0].y)
        : positions(
            cards.map((c) => ({ pageId: c.id, x: c.x, y: c.y })),
            revision
          )
    void request.finally(() => {
      for (const c of cards) if (pendingDrops.get(c.id) === c) pendingDrops.delete(c.id)
      schedule()
    })
  }
  let drag:
    | {
        type: 'pan' | 'move' | 'link' | 'marquee'
        pointerId: number
        pick?: { ids: string[]; groupId?: string }
        group?: { id: string; label: boolean; locked: boolean; started: boolean }
        node?: Card
        panOrigin?: { x: number; y: number }
        startX: number
        startY: number
        origin?: { x: number; y: number }
        cards?: Card[]
        revision: number
        targets?: GroupFrame[]
        bounds?: {
          left: number
          right: number
          top: number
          bottom: number
          stack: boolean
        }
        initial?: string[]
        additive?: boolean
        toggleOnTap?: boolean
      }
    | undefined
  let mouse = { x: 0, y: 0 },
    moved = new Map<string, Card>()
  function selectedCards(pageIds = selectedIds) {
    const ids = new Set(pageIds)
    for (const stack of collapsedStacks)
      if (stack.pageIds.some((id) => ids.has(id))) for (const id of stack.pageIds) ids.add(id)
    return project.pages.filter((c) => ids.has(c.id)).map(node)
  }
  async function insert(targetGroupId: string, index: number) {
    const selected = new Set(selectedIds)
    const pageIds: string[] = []
    const seen = new Set<string>()
    for (const id of [...project.order, ...project.pages.map((c) => c.id)]) {
      if (!selected.has(id) || seen.has(id)) continue
      const stack = collapsedStacks.find((g) => g.pageIds.includes(id) && selected.has(g.pageIds[0]))
      for (const member of stack?.pageIds ?? [id]) {
        if (selected.has(member) && !seen.has(member)) {
          seen.add(member)
          pageIds.push(member)
        }
      }
    }
    if (pageIds.length) await insertIntoGroup({ groupId: targetGroupId || null, pageIds, index })
  }
  export function nudge(key: string, distance: number) {
    const cards = selectedCards()
    if (!cards.length || cards.some((c) => c.locked)) return
    const dx = key === 'ArrowLeft' ? -distance : key === 'ArrowRight' ? distance : 0
    const dy = key === 'ArrowUp' ? -distance : key === 'ArrowDown' ? distance : 0
    persist(cards.map((c) => ({ ...c, x: c.x + dx, y: c.y + dy })))
    schedule()
  }
  function arrangeSelection(action: Arrangement) {
    const cards = selectedCards()
    if (!sameGroupMembership(project.slideGroups, new Set(cards.map((c) => c.id)))) return
    const positions = selectionPositions(cards, collapsedStacks, action, project)
    if (!positions.length) return
    const byId = new Map(positions.map((position) => [position.pageId, position]))
    persist(cards.map((card) => ({ ...card, ...byId.get(card.id) })))
    schedule()
  }
  const marked = $derived(new Set(selectedIds))
  let byId = $derived(new Map(project.pages.map((c) => [c.id, c])))
  const sizes = $derived(new Map(project.pages.map((card) => [card.id, artboardSize(project, card)])))
  const selectedCard = $derived(byId.get(selected) ?? slide)
  const previewSize = $derived(getPageFormat(project, selectedCard))
  const slideMatchesSelection = $derived(
    selectedCard && slide?.id === selected &&
      slide.version === selectedCard.version &&
      slide.presentationRevision === (selectedCard.previewRevision ?? project.revision)
  )
  type LiveNode = PreviewRequest & { x: number; y: number; width: number; height: number; opacity: number; paintIndex: number }
  let liveNodes = $state.raw<LiveNode[]>([])
  const overlayReady = new Set<string>()
  type CanvasWithHtml = CanvasRenderingContext2D & {
    drawElementImage?: (element: HTMLElement, x: number, y: number, width: number, height: number,
      options: { preserveElementGeometry: boolean }) => void
  }
  let supportsCanvasHtml = $state(false)
  const nativeRejected = new SvelteSet<string>()
  const nativeFrames = new Map<string, HTMLIFrameElement>()
  function useCanvasHtml(key: string, content: PresentationSlide) {
    return supportsCanvasHtml && !nativeRejected.has(key) && !content.js.trim() &&
      !/<(?:script|iframe)\b|\son[a-z]+\s*=/i.test(content.html)
  }
  function paintSlideHtml(ctx: CanvasWithHtml, key: string, width: number, height: number) {
    const element = nativeFrames.get(key)
    if (!element?.isConnected) return false
    try {
      ctx.drawElementImage!(element, 0, 0, width, height, { preserveElementGeometry: true })
      return true
    } catch {
      nativeFrames.delete(key)
      nativeRejected.add(key)
      return false
    }
  }
  function syncLiveNodes(next: LiveNode[]) {
    // Moving an iframe in the DOM reloads its document. Only the canvas paint order
    // and the fallback's stacking order should follow selection.
    const entering = new Map(next.map((item) => [item.key, item]))
    const mounted: LiveNode[] = []
    for (const { key } of liveNodes) {
      const item = entering.get(key)
      if (!item) continue
      mounted.push(item)
      entering.delete(key)
    }
    const sameKeys = mounted.length === liveNodes.length && !entering.size
    if (!sameKeys) {
      mounted.push(...entering.values())
      const keys = new Set(next.map(({ key }) => key))
      for (const key of overlayReady) if (!keys.has(key)) overlayReady.delete(key)
      for (const key of nativeFrames.keys()) if (!keys.has(key)) nativeFrames.delete(key)
      for (const key of nativeRejected) if (!keys.has(key)) nativeRejected.delete(key)
      previewSources.updateVisible(mounted)
    }
    if (sameKeys && mounted.every((node, i) => {
      const previous = liveNodes[i]
      return node.x === previous.x && node.y === previous.y && node.width === previous.width &&
        node.height === previous.height && node.opacity === previous.opacity && node.paintIndex === previous.paintIndex
    })) return
    liveNodes = mounted
  }
  function sizeOf(card: Card) {
    return sizes.get(card.id) ?? artboardSize(project, card)
  }
  const included = $derived(new Set(route?.order ?? project.order))
  const pageNumbers = $derived(new Map(route?.order.map((key, index) => [representatives.get(key) ?? key, index + 1])))
  const filterGroups = $derived(route && new Set(
    route.sections.flatMap(({id, order}) => id && order.length ? [id] : [])
  ))
  const filterCards = $derived(route && new Set(route.order.map((id) => representatives.get(id) ?? id)))
  const fadedOpacity = 0.22
  const stackByRepresentative = $derived(new Map(collapsedStacks.map((stack) => [stack.pageIds[0], stack])))
  const visibleCards = $derived(project.pages.filter((c) => (representatives.get(c.id) ?? c.id) === c.id))
  type Bounds = { left: number; top: number; right: number; bottom: number }
  function boundsOf(cards: Card[]): Bounds {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const card of cards) {
      const { width, height } = sizeOf(card)
      left = Math.min(left, card.x)
      top = Math.min(top, card.y)
      right = Math.max(right, card.x + width)
      bottom = Math.max(bottom, card.y + height)
    }
    return { left, top: top - 36, right, bottom }
  }
  const overviewBounds = $derived(visibleCards.length ? boundsOf(visibleCards) : undefined)
  function fitZoom({ left, top, right, bottom }: Bounds) {
    const extra = groupLayout.regions.length ? 56 : 0
    return Math.min(Math.max(1, w - 72) / (right - left), Math.max(1, h - 105 - extra) / (bottom - top))
  }
  const overviewZoom = $derived(w && h && overviewBounds ? Math.min(maxOverviewZoom, fitZoom(overviewBounds)) : maxOverviewZoom)
  const minZoom = $derived(overviewZoom / 3)
  function clampZoom(value: number) {
    return Math.max(minZoom, Math.min(maxZoom, value))
  }
  const thumbnails = new BoardThumbnails(untrack(() => previewSources.thumbnails))
  let frames = $state.raw<GroupFrame[]>([])
  let preview = $state.raw<{ drop: GroupDrop; draft: Project; slot: Card }>()
  const layoutProject = $derived(preview?.draft ?? project)
  const layoutCards = $derived(preview ? new Map(preview.draft.pages.map((c) => [c.id, c])) : byId)
  const layoutRegions = $derived(
    preview ? groupRegions(preview.draft.slideGroups, pageIds, representatives).regions : groupLayout.regions
  )
  const edges = $derived(route ? submissionEdges(route.sections, representatives) : [])
  const groupRanks = $derived.by(() => {
    const ranks = new Map<string, number[]>()
    route?.sections.forEach(({ id }, index) => {
      if (!id) return
      const visits = ranks.get(id) ?? []
      visits.push(index + 1)
      ranks.set(id, visits)
    })
    return ranks
  })
  function schedule() {
    if (alive && !raf) raf = requestAnimationFrame(draw)
  }
  const motion = new BoardMotion()
  let previousOrder: string[] = []
  let previousSizes = new Map<string, { width: number; height: number }>()
  let releasing = false
  let railWasPreviewing = false
  $effect.pre(() => {
    if (
      (preview && preview.draft.revision !== project.revision) ||
      (drag?.group && drag.revision !== project.revision)
    ) {
      untrack(cancelMove)
      return
    }
    const next = layoutProject.order,
      cards = layoutCards
    const currentSizes = sizes
    const resized = [...currentSizes].some(([id, size]) => {
      const previous = previousSizes.get(id)
      return previous && (previous.width !== size.width || previous.height !== size.height)
    })
    previousSizes = currentSizes
    const railTransition = !!railPreviewId || railWasPreviewing
    if (railTransition) {
      const targets = visibleCards
      untrack(() => {
        if (focused || autoFit) frameCards(targets, true, !focused)
      })
    }
    if (resized && !railTransition) {
      untrack(() => {
        if (autoFit && !focused) fit()
      })
    }
    railWasPreviewing = !!railPreviewId
    const changed =
      previousOrder.length !== next.length ||
      next.some((id, i) => previousOrder[i] !== id) ||
      !!preview ||
      railTransition ||
      releasing
    releasing = false
    const animate =
      changed && !untrack(() => focused) && !matchMedia('(prefers-reduced-motion: reduce)').matches
    motion.update(cards, animate, (id) => moved.has(id) || pendingDrops.has(id))
    previousOrder = next
    schedule()
  })
  function node(c: Card) {
    const moving = moved.get(c.id)
    if (moving) return moving
    const local = pendingDrops.get(c.id)
    return local ? { ...c, x: local.x, y: local.y } : motion.at(layoutCards.get(c.id) ?? c)
  }
  // The hit target follows the rendered outlet when a column flows downwards.
  const bottomPorts = new Set<string>()
  let camera:
    | { start: number; x: number; y: number; zoom: number; to: { x: number; y: number; zoom: number } }
    | undefined
  // Only the last pointer sample can be painted. Preserve the final drop
  // synchronously even when pointerup arrives before the next animation frame.
  type Sample = Pick<PointerEvent, 'clientX' | 'clientY' | 'offsetX' | 'offsetY'>
  let queuedMove: Sample | undefined
  const detaching = new Set<string>()
  function track(e: PointerEvent) {
    if (!drag) return move(e)
    if (e.pointerId !== drag.pointerId) return
    const { clientX, clientY, offsetX, offsetY } = e
    queuedMove = { clientX, clientY, offsetX, offsetY }
    schedule()
  }
  function draw() {
    if (queuedMove && drag) move(queuedMove)
    queuedMove = undefined
    raf = 0
    if (!w || !h) return
    if (motion.advance()) schedule()
    if (camera) {
      const t = Math.min(1, (performance.now() - camera.start) / 205)
      const remaining = (1 - t) ** 3
      x = camera.to.x + (camera.x - camera.to.x) * remaining
      y = camera.to.y + (camera.y - camera.to.y) * remaining
      zoom = camera.to.zoom + (camera.zoom - camera.to.zoom) * remaining
      if (t < 1) schedule()
      else camera = undefined
    }
    if (focused) {
      const card = byId.get(selected)
      if (card) centerPreview(card)
    } else zoomAt(clampZoom(zoom), w / 2, h / 2)
    const ctx = canvas.getContext('2d')!,
      ratio = canvas.width / w
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.fillStyle = '#f7f7f9'
    ctx.fillRect(0, 0, w, h)
    // Hit testing uses the original targets. Paint from the same moving
    // coordinates as the thumbnails and connectors, including pending writes.
    const routeFrames = route && flow && !focused ? new Map<string, GroupFrame>() : undefined
    const nextFrames = focused
      ? []
      : groupFrames(
          layoutRegions,
          (id) =>
            preview?.drop.pageId === id
              ? preview.slot
              : ((detaching.has(id) ? undefined : (moved.get(id) ?? pendingDrops.get(id))) ??
                motion.at(layoutCards.get(id)!)),
          { x, y, zoom, w, h, captionHeight },
          detaching,
          layoutProject,
          routeFrames
        )
    if (!sameFrames(frames, nextFrames)) frames = nextFrames
    for (const frame of frames) {
      const current = frame.groups.some((group) =>
        filterGroups ? filterGroups.has(group.id) : group.id === layoutProject.activeGroupId
      )
      ctx.globalAlpha = route && !current ? fadedOpacity : 1
      const lifting = !!moved.size && !!drag?.group && frame.groups.some((g) => g.id === drag?.group?.id)
      const receiving = (current && !!preview) || lifting
      ctx.beginPath()
      ctx.roundRect(frame.x + 0.5, frame.y + 0.5, frame.width - 1, frame.height - 1, frame.compact ? 8 : 12)
      ctx.fillStyle = current || lifting ? '#e1f4ea' : '#ededef'
      ctx.fill()
      ctx.lineWidth = receiving ? 2 : 1
      ctx.strokeStyle = receiving ? '#13945a' : current ? '#8ccfac' : '#dedee5'
      if (frame.empty) ctx.setLineDash([4, 4])
      ctx.stroke()
      if (frame.empty) ctx.setLineDash([])
    }
    ctx.globalAlpha = 1
    ctx.translate(x, y)
    ctx.scale(zoom, zoom)
    const left = -x / zoom,
      top = -y / zoom,
      right = left + w / zoom,
      bottom = top + h / zoom
    bottomPorts.clear()
    const line = (a: Card, b: Card | { x: number; y: number }) => {
      const { width: aw, height: ah } = sizeOf(a)
      const target = 'id' in b ? sizeOf(b) : undefined
      const pending = !target
      const down = pending ? bottomPorts.has(a.id) : Math.abs(a.x - b.x) < aw * 0.45 && b.y > a.y + ah + 24
      if (down && target) bottomPorts.add(a.id)
      const sx = a.x + (down ? aw * 0.76 : aw),
        sy = a.y + (down ? ah : ah / 2),
        ex = b.x + (down && target ? target.width * 0.76 : 0),
        ey = b.y + (target && !down ? target.height / 2 : 0)
      if (
        Math.max(sx, ex) + 90 < left ||
        Math.min(sx, ex) - 90 > right ||
        Math.max(sy, ey) + 50 < top ||
        Math.min(sy, ey) - 50 > bottom
      )
        return
      ctx.lineWidth = 1.7 / zoom
      ctx.strokeStyle = pending ? '#08784c' : '#27a36a'
      ctx.beginPath()
      ctx.moveTo(sx, sy)
      if (down) {
        const bend = Math.max(12, Math.abs(ey - sy) * 0.45)
        ctx.bezierCurveTo(sx, sy + bend, ex, ey - bend, ex, ey)
      } else if (!pending && Math.abs(ey - sy) < ah * 0.2 && ex - sx > aw) {
        // Route around the excluded slides in this row.
        const mid = sy + ah / 2 + captionHeight / zoom + 28
        ctx.bezierCurveTo(sx + 30, sy, sx, mid, sx + 46, mid)
        ctx.lineTo(ex - 46, mid)
        ctx.bezierCurveTo(ex, mid, ex - 30, ey, ex, ey)
      } else if (ex < sx - 10 && !pending && ey > sy + ah) {
        const mid = (sy + ey) / 2 - 13
        ctx.bezierCurveTo(sx + 55, sy, sx + 55, mid, sx, mid)
        ctx.lineTo(ex, mid)
        ctx.bezierCurveTo(ex - 55, mid, ex - 55, ey, ex, ey)
      } else {
        const bend = Math.max(16, Math.abs(ex - sx) * 0.45)
        ctx.bezierCurveTo(sx + bend, sy, ex - bend, ey, ex, ey)
      }
      ctx.stroke()
      if (zoom > 0.25) {
        ctx.fillStyle = '#14975c'
        ctx.beginPath()
        ctx.moveTo(ex, ey)
        if (down) {
          ctx.lineTo(ex - 6, ey - 10)
          ctx.lineTo(ex + 6, ey - 10)
        } else {
          ctx.lineTo(ex - 10, ey - 6)
          ctx.lineTo(ex - 10, ey + 6)
        }
        ctx.fill()
      }
    }
    if (routeFrames) {
      const boxes = [...new Set(routeFrames.values())]
      const cardBox = (card: Card) => {
        const size = sizeOf(card)
        return {
          x: x + card.x * zoom, y: y + card.y * zoom,
          width: size.width * zoom, height: size.height * zoom
        }
      }
      // Give the earlier arrow priority when the route doubles back across it.
      for (let i = edges.length - 1; i >= 0; i--) {
        const { from, to, exit, enter } = edges[i]
        const source = byId.get(from), target = byId.get(to)
        if (!source || !target) continue
        const a = preview?.drop.pageId === from ? preview.slot : node(source)
        const b = preview?.drop.pageId === to ? preview.slot : node(target)
        const start = exit ? routeFrames.get(exit) : undefined
        const end = enter ? routeFrames.get(enter) : undefined
        if (start === end) {
          line(a, b)
          continue
        }
        ctx.save()
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
        drawSubmissionPath(ctx, submissionPath(start ?? cardBox(a), end ?? cardBox(b), boxes))
        ctx.restore()
      }
    }
    if (preview) {
      const { x: tx, y: ty } = preview.slot
      const { width, height } = sizeOf(preview.slot)
      ctx.save()
      ctx.fillStyle = '#12915c1a'
      ctx.fillRect(tx, ty, width, height)
      ctx.strokeStyle = '#118655'
      ctx.lineWidth = 2 / zoom
      ctx.setLineDash([5 / zoom, 4 / zoom])
      ctx.strokeRect(tx, ty, width, height)
      ctx.restore()
    }
    if (drag?.type === 'link') line(drag.node!, mouse)
    const visible = new Set<string>()
    // Paint the active card last so it stays above its neighbours during a drag.
    const highlighted = railPreviewId ?? selected
    const topCard = byId.get(focused ? selected : (representatives.get(highlighted) ?? highlighted))
    const drawOrder = focused
      ? []
      : visibleCards.filter((card) => {
          if (card === topCard) return false
          const c = node(card)
          const { width, height } = sizeOf(c)
          return (
            c.x + width + 14 >= left &&
            c.x - 14 <= right &&
            c.y + height + captionHeight / zoom >= top &&
            c.y <= bottom
          )
        })
    if (topCard) drawOrder.push(topCard)
    const currentKeys = new Set(liveNodes.map(({ key }) => key))
    const candidates = focused ? [] : drawOrder.flatMap((card) => {
      const c = node(card)
      const { width, height } = sizeOf(c)
      const visibleWidth = (Math.min(right, c.x + width) - Math.max(left, c.x)) * zoom
      const visibleHeight = (Math.min(bottom, c.y + height) - Math.max(top, c.y)) * zoom
      if (visibleWidth < 64 || visibleHeight < 36) return []
      const request = previewRequest(c, project.revision)
      const thumb = thumbnailSize(project, c)
      const edge = Math.max(width, height) * zoom * ratio
      // Hysteresis keeps loaded frames during small changes around the thumbnail's resolution.
      if (edge <= Math.max(thumb.width, thumb.height) * (currentKeys.has(request.key) ? 0.9 : 1)) return []
      return [{
        ...request,
        x: x + c.x * zoom,
        y: y + c.y * zoom,
        width: width * zoom,
        height: height * zoom,
        area: visibleWidth * visibleHeight
      }]
    })
    // Keep the cost of laying out slides and running their scripts independent of board size.
    candidates.sort((a, b) => b.area - a.area || a.pageId.localeCompare(b.pageId))
    const prominent = new Map(candidates.slice(0, 4).map((item) => [item.pageId, item]))
    const nextLiveNodes: LiveNode[] = []
    const captions = captionHeight && !focused ? slideCaptionSpace(w, h) : undefined
    const showPorts = zoom > 0.29 && !route && !selecting
    const names: { title: string; left: number; centerY: number; width: number; active: boolean; faded: boolean }[] = []
    if (captions) {
      for (const frame of frames) captions.reserve({
        left: frame.x, top: frame.y, right: frame.x + frame.width, bottom: frame.y + groupFrameHeaderHeight(frame)
      })
    }
    thumbnails.begin(zoom * ratio, drawOrder.length)
    for (const [paintIndex, original] of drawOrder.entries()) {
      const c = node(original)
      const { width, height } = sizeOf(c)
      const portX = width * 0.76
      const stack = stackByRepresentative.get(c.id)
      const faded = !!filterCards && !filterCards.has(c.id)
      const active =
          (!selecting &&
            drag?.type !== 'marquee' &&
            c.id === (representatives.get(highlighted) ?? highlighted)) ||
          marked.has(c.id) ||
          !!stack?.pageIds.some((id) => marked.has(id))
      ctx.save()
      ctx.translate(c.x, c.y)
      if (preview?.drop.pageId === c.id) ctx.globalAlpha = 0.8
      if (route) ctx.globalAlpha = faded ? fadedOpacity : 1
      else if (!included.has(c.id) && !active) ctx.globalAlpha = 0.53
      const detail = prominent.get(c.id)
      if (detail) nextLiveNodes.push({ ...detail, opacity: ctx.globalAlpha, paintIndex })
      if (detail && overlayReady.has(detail.key)) {
        // Reveal the HTML under the canvas while drawing the outline and ports on top.
        ctx.clearRect(0, 0, width, height)
      } else {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, width, height)
        if (!detail || !paintSlideHtml(ctx, detail.key, width, height))
          thumbnails.draw(ctx, c, project, visible, width, height, schedule)
      }
      if (captions) {
        const left = x + c.x * zoom, top = y + c.y * zoom
        const bottom = top + height * zoom
        captions.reserve({ left, top, right: left + width * zoom, bottom })
        names.push({
          title: stack
            ? m.editor_stack_count({
                name: stack.name,
                included: stack.pageIds.filter((id) => included.has(id)).length,
                total: stack.pageIds.length
              })
            : c.title,
          left,
          centerY: bottom + captionHeight / 2,
          width: (showPorts && bottomPorts.has(c.id) ? portX * zoom - 8 : width * zoom),
          active,
          faded
        })
      }
      if (focused) {
        ctx.restore()
        continue
      }
      const picked = !!pickPages && !faded
      ctx.lineWidth = (active ? 2 : picked ? 1.5 : 1) / zoom
      ctx.strokeStyle = picked && !active ? '#13945a' : active ? '#161719' : '#14142716'
      ctx.strokeRect(0, 0, width, height)
      if (picked && zoom >= 0.15) {
        const text = String(pageNumbers.get(c.id))
        ctx.save()
        ctx.scale(1 / zoom, 1 / zoom)
        ctx.fillStyle = '#08784c'
        ctx.font = '650 11px sans-serif'
        const badge = Math.max(18, ctx.measureText(text).width + 9)
        ctx.beginPath()
        ctx.roundRect(3, 3, badge, 17, 5)
        ctx.fill()
        ctx.fillStyle = '#fff'
        ctx.textBaseline = 'middle'
        ctx.textAlign = 'center'
        ctx.fillText(text, 3 + badge / 2, 12)
        ctx.restore()
      }
      if (showPorts && active) {
        ctx.fillStyle = '#fff'
        ctx.strokeStyle = '#13945a'
        ctx.lineWidth = 2
        ctx.beginPath()
        const down = bottomPorts.has(c.id)
        ctx.arc(down ? portX : width, down ? height : height / 2, 7, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      ctx.restore()
    }
    if (captions) {
      ctx.save()
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      const fontSize = Math.min(12, 10 + 4 * zoom)
      ctx.font = `550 ${fontSize}px -apple-system, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      // The selected slide is last in the draw order, so give its caption first claim on space.
      for (const name of names.reverse()) {
        const label = fitSlideCaption(name.title, name.width - 6, (text) => ctx.measureText(text).width)
        if (!label) continue
        const centerX = name.left + name.width / 2
        if (!captions.place({
          left: centerX - label.width / 2 - 2,
          right: centerX + label.width / 2 + 2,
          top: name.centerY - fontSize / 2 - 1,
          bottom: name.centerY + fontSize / 2 + 1
        })) continue
        ctx.globalAlpha = name.faded ? fadedOpacity : 1
        ctx.fillStyle = name.active ? '#161719' : '#484851'
        ctx.fillText(label.text, centerX, name.centerY)
      }
      ctx.restore()
    }
    if (drag?.type === 'marquee' && drag.origin) {
      const left = Math.min(drag.origin.x, mouse.x),
        top = Math.min(drag.origin.y, mouse.y)
      ctx.fillStyle = '#19191c14'
      ctx.strokeStyle = '#161719'
      ctx.lineWidth = 1 / zoom
      ctx.fillRect(left, top, Math.abs(mouse.x - drag.origin.x), Math.abs(mouse.y - drag.origin.y))
      ctx.strokeRect(left, top, Math.abs(mouse.x - drag.origin.x), Math.abs(mouse.y - drag.origin.y))
    }
    thumbnails.end(visible)
    syncLiveNodes(nextLiveNodes)
  }
  // Reserve 48px for the overview button and 64px for navigation and the edit dock.
  const focusTop = 48,
    focusBottom = 64
  const focusOffset = (focusTop - focusBottom) / 2
  function centerPreview(card: Card) {
    const { width, height } = sizeOf(card)
    previewWidth = Math.max(
      1,
      Math.min(w - Math.min(96, w * 0.1), ((h - focusTop - focusBottom) * width) / height, width * maxZoom)
    )
    zoom = previewWidth / width
    x = w / 2 - (card.x + width / 2) * zoom
    y = h / 2 + focusOffset - (card.y + height / 2) * zoom
  }
  export function focus(id: string) {
    stopSelecting()
    const original = byId.get(id)
    if (!original || !w || !h) return
    const c = node(original)
    camera = undefined
    motion.stop()
    focused = true
    autoFit = false
    centerPreview(c)
    schedule()
  }
  export function fit() {
    if (focused && host.contains(document.activeElement)) canvas.focus({ preventScroll: true })
    frameCards(visibleCards, true, focused)
  }
  export function locate(pageId: string) {
    const card = byId.get(representatives.get(pageId) ?? pageId)
    if (card) frameCards([card], false, true)
  }
  function fitSelection() {
    if (pickPages) {
      locate(selected)
      return
    }
    if (!selecting) {
      select(selected)
      focus(selected)
      return
    }
    // A folded stack occupies just its representative's rectangle on the board.
    const targets = new Set(selectedIds.map((id) => representatives.get(id) ?? id))
    const cards = visibleCards.filter((c) => targets.has(c.id))
    if (cards.length) frameCards(cards, false)
  }
  function frameCards(cards: Card[], all: boolean, animate = false) {
    camera = undefined
    focused = false
    autoFit = all
    if (!cards.length) {
      schedule()
      return
    }
    const bounds = all ? overviewBounds! : boundsOf(cards)
    const { left, top, right, bottom } = bounds
    const nextZoom = all ? overviewZoom : clampZoom(fitZoom(bounds))
    const to = {
      x: (w - (right + left) * nextZoom) / 2,
      y: (h - 36 - (bottom + top) * nextZoom) / 2,
      zoom: nextZoom
    }
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      camera = { start: performance.now(), x, y, zoom, to }
    else {
      x = to.x
      y = to.y
      zoom = to.zoom
    }
    schedule()
  }
  function scale(factor: number, cx = w / 2, cy = h / 2) {
    const next = clampZoom(zoom * factor)
    if (!focused && next === zoom) return
    focused = false
    autoFit = false
    camera = undefined
    zoomAt(next, cx, cy)
    schedule()
  }
  function zoomAt(next: number, cx: number, cy: number) {
    if (next === zoom) return
    x = cx - ((cx - x) * next) / zoom
    y = cy - ((cy - y) * next) / zoom
    zoom = next
  }
  function point(e: Pick<MouseEvent, 'offsetX' | 'offsetY'>) {
    return { x: (e.offsetX - x) / zoom, y: (e.offsetY - y) / zoom }
  }
  function hit(p: { x: number; y: number }) {
    const contains = (c: Card) => {
      const { width, height } = sizeOf(c)
      return (
        p.x >= c.x - 4 && p.x <= c.x + width + 12 && p.y >= c.y - 3 &&
        p.y <= c.y + height + Math.max(captionHeight / zoom, bottomPorts.has(c.id) ? 12 : 3)
      )
    }
    const current = byId.get(focused ? selected : (representatives.get(selected) ?? selected))
    if (current && contains(node(current))) return node(current)
    if (focused) return
    const match = visibleCards.findLast((c) => contains(node(c)))
    return match ? node(match) : undefined
  }
  function port(c: Card, p: { x: number; y: number }) {
    const down = bottomPorts.has(c.id)
    const { width, height } = sizeOf(c)
    return (
      !route &&
      !selecting &&
      !focused &&
      zoom > 0.29 &&
      Math.hypot(p.x - c.x - (down ? width * 0.76 : width), p.y - c.y - (down ? height : height / 2)) < Math.max(13, 10 / zoom)
    )
  }
  let dropHint = $state('')
  let candidate: GroupDrop | undefined
  function clearCandidate() {
    candidate = undefined
    preview = undefined
    dropHint = ''
  }

  function findTarget(card: Card, targets: GroupFrame[]) {
    const px = x + mouse.x * zoom,
      py = y + mouse.y * zoom
    const frame = targets.find((f) => px >= f.x && px <= f.x + f.width && py >= f.y && py <= f.y + f.height)
    // The final slot can extend beyond the old frame. Following the preview
    // into that newly opened space must still commit the same insertion.
    if (!frame)
      return (
        !!preview &&
        mouse.x >= preview.slot.x &&
        mouse.x <= preview.slot.x + sizeOf(preview.slot).width &&
        mouse.y >= preview.slot.y &&
        mouse.y <= preview.slot.y + sizeOf(preview.slot).height
      )
    const target = frame.groups.find((g) => g.id === project.activeGroupId) ?? frame.groups[0]
    const group = project.slideGroups.find((g) => g.id === target.id)
    if (!group) return false
    if (group.order.includes(card.id)) {
      if (
        groupLayout.regions.some(
          (r) => r.groups.some((g) => g.id === group.id) && r.members.includes(card.id)
        )
      )
        return false
      clearCandidate()
      dropHint = m.editor_shared_slide()
      return true
    }
    const region = groupLayout.regions.find((r) => r.groups.some((g) => g.id === target.id))
    if (!region) return false
    const lane = region.members.map((id) => byId.get(id)!)
    const vertical = verticalLane(lane.length > 1 ? lane : group.order.map((id) => byId.get(id)!))
    const index = region.emptySlot?.index ?? insertionAt(group.order, lane, mouse, vertical, project)
    if (candidate?.targetGroupId === target.id && candidate.index === index) return true
    candidate = { targetGroupId: target.id, index, pageId: card.id }
    try {
      const draft = transferGroupPage(project, candidate)
      preview = { drop: candidate, draft, slot: draft.pages.find((c) => c.id === card.id)! }
      dropHint = m.editor_drop_position({ name: target.name, position: index + 1 })
    } catch (error) {
      preview = undefined
      dropHint = (error as Error).message
    }
    return true
  }

  export function cancelMove() {
    if (!drag) return false
    if (drag.type === 'marquee') selectedIds = drag.initial ?? []
    queuedMove = undefined
    if (drag.node) detaching.delete(drag.node.id)
    if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId)
    if (preview) {
      releasing = true
      motion.release(moved.get(preview.drop.pageId)!)
    }
    drag = undefined
    moved.clear()
    clearCandidate()
    updateCursor()
    schedule()
    return true
  }
  let removeOnDrop = false
  function dragBounds(id: string) {
    const stack = project.stacks?.find((s) => !s.collapsed && s.pageIds.includes(id))
    const branch = groupLayout.regions.find(
      (r) => r.groups.some((g) => g.id === project.activeGroupId) && r.members.includes(id)
    )
    if (
      !stack &&
      (!branch ||
        project.order.length < 2 ||
        project.slideGroups.some((g) => g.id !== project.activeGroupId && g.order.includes(id)))
    )
      return
    const cards = (stack?.pageIds ?? branch!.members).map((key) => byId.get(key)!)
    return {
      left: Math.min(...cards.map((c) => c.x)),
      right: Math.max(...cards.map((c) => c.x + sizeOf(c).width)),
      top: Math.min(...cards.map((c) => c.y)),
      bottom: Math.max(...cards.map((c) => c.y + sizeOf(c).height)),
      stack: !!stack
    }
  }
  function showGroupMenu(anchor: MenuAnchor, groupId: string) {
    if (pickPages || !tools) return false
    cancelMove()
    tools.openGroup(anchor, groupId)
  }
  function showMenu(anchor: MenuAnchor) {
    if (focused || pickPages) return false
    const rect = canvas.getBoundingClientRect()
    const offsetX = anchor.x - rect.left, offsetY = anchor.y - rect.top
    const id = anchor.keyboard
      ? (selectedIds[0] ?? selected)
      : hit(point({ offsetX, offsetY }))?.id
    if (!id) {
      const frame = frameAt(offsetX, offsetY)
      if (!frame) return false
      const group = frame.groups.find((g) => g.id === project.activeGroupId) ?? frame.groups[0]
      return showGroupMenu(anchor, group.id)
    }
    cancelMove()
    if (!selecting) select(id)
    context(anchor, id, tools?.selectionAction(anchor, id))
  }
  function frameAt(px: number, py: number) {
    return frames.findLast(
      (f) => !f.empty && px >= f.x && px <= f.x + f.width && py >= f.y && py <= f.y + f.height
    )
  }
  function updateCursor() {
    if (drag) return
    if (focused) {
      canvas.style.cursor = 'default'
      return
    }
    const c = !spaceHeld ? hit(mouse) : undefined
    const overGroup = !c && frameAt(mouse.x * zoom + x, mouse.y * zoom + y)
    if (pickPages && !spaceHeld) canvas.style.cursor = c || overGroup ? 'pointer' : 'crosshair'
    else if (c && port(c, mouse)) canvas.style.cursor = 'crosshair'
    else canvas.style.cursor = spaceHeld || c || overGroup ? 'grab' : 'default'
  }
  export function hand(held: boolean) {
    if (held === spaceHeld) return
    spaceHeld = held
    updateCursor()
  }
  function blur() {
    hand(false)
    cancelMove()
  }
  function down(e: PointerEvent, labelFrame?: GroupFrame, labelId?: string) {
    if (focused) {
      // Keep the text caret in the iframe when the user misses the slide.
      if (e.button !== 0) return
      e.preventDefault()
      pressOutside()
      return
    }
    if (drag || !e.isPrimary || e.button !== 0 || (e.ctrlKey && e.pointerType === 'mouse')) return
    camera = undefined
    // Capture on the stable canvas. A label may leave the viewport mid-drag.
    canvas.setPointerCapture(e.pointerId)
    const start = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, revision: project.revision }
    if (spaceHeld) {
      // Client deltas also work when the press originated on a group label.
      drag = { ...start, type: 'pan', panOrigin: { x, y } }
      canvas.style.cursor = 'grabbing'
      return
    }
    mouse = point(e)
    const c = labelFrame ? undefined : hit(mouse)
    const frame = labelFrame ?? (!c && !e.shiftKey ? frameAt(e.offsetX, e.offsetY) : undefined)
    if (pickPages && (frame || c)) {
      const groupId = frame?.groups[0].id
      const ids = c ? membersOf(c.id) : project.slideGroups.find((g) => g.id === groupId)?.order ?? []
      drag = { ...start, type: 'pan', panOrigin: { x, y }, pick: { ids, groupId } }
      return
    }
    if (frame) {
      const id = labelId ?? frame.groups.find((g) => g.id === project.activeGroupId)?.id ?? frame.groups[0].id
      const region = groupLayout.regions.find((r) => r.groups.some((g) => g.id === id))
      if (!region?.members.length) return
      // Only move the framed branch. Shared entrances and exits stay in place.
      const cards = region.members
        .flatMap((key) => stackByRepresentative.get(key)?.pageIds ?? [key])
        .map((key) => pendingDrops.get(key) ?? byId.get(key)!)
      drag = {
        ...start,
        type: 'move',
        cards,
        group: { id, label: !!labelFrame, locked: cards.some((card) => card.locked), started: false }
      }
      canvas.style.cursor = 'grabbing'
      return
    }
    const toggleOnTap = !!c && e.shiftKey && marked.has(c.id)
    if (c) {
      if (e.shiftKey) {
        if (!toggleOnTap) toggleSelection(c.id)
      } else if (!marked.has(c.id)) {
        if (selecting) stopSelecting()
        anchorId = c.id
        select(c.id)
      }
    }
    const type = c ? (port(c, mouse) ? 'link' : 'move') : 'marquee'
    removeOnDrop = false
    drag = {
      ...start,
      targets: type === 'move' && !selecting && c && membersOf(c.id).length === 1 ? frames : undefined,
      node: c,
      bounds:
        type === 'move' && !selecting && c && membersOf(c.id).length === 1 ? dragBounds(c.id) : undefined,
      toggleOnTap,
      type,
      additive: e.shiftKey,
      origin: { ...mouse },
      cards: type === 'move' ? selectedCards(selecting ? selectedIds : membersOf(c!.id)) : undefined,
      initial: type === 'marquee' ? [...selectedIds] : undefined
    }
    canvas.style.cursor = type === 'marquee' ? 'crosshair' : 'grabbing'
  }
  function move(e: Sample) {
    mouse = point(e)
    if (!drag) return updateCursor()
    if (drag.group) {
      const dx = e.clientX - drag.startX,
        dy = e.clientY - drag.startY
      if (!drag.group.started && Math.hypot(dx, dy) < 4) return
      drag.group.started = true
      if (drag.group.locked) {
        dropHint = m.editor_locked_group()
        canvas.style.cursor = 'not-allowed'
        return
      }
      // Derive one world-space delta from the initial press at any zoom.
      // Reuse each card for the frame, curves and thumbnails until release.
      const tx = Math.round(dx / zoom),
        ty = Math.round(dy / zoom)
      for (const card of drag.cards!) {
        let copy = moved.get(card.id)
        if (!copy) {
          copy = { ...card }
          moved.set(card.id, copy)
        }
        copy.x = card.x + tx
        copy.y = card.y + ty
      }
      schedule()
      return
    }
    if (drag.type === 'pan' && drag.panOrigin) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return
      focused = false
      autoFit = false
      x = drag.panOrigin.x + e.clientX - drag.startX
      y = drag.panOrigin.y + e.clientY - drag.startY
      mouse = point(e)
    }
    if (
      drag.type === 'move' &&
      (moved.size || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3)
    ) {
      if (drag.cards?.some((card) => card.locked)) return
      const dx = Math.round(mouse.x - drag.origin!.x),
        dy = Math.round(mouse.y - drag.origin!.y)
      moved = new Map(drag.cards!.map((c) => [c.id, { ...c, x: c.x + dx, y: c.y + dy }]))
      const bounds = drag.bounds
      const c = moved.get(drag.node!.id)!
      removeOnDrop = false
      detaching.delete(c.id)
      if (drag.targets && drag.revision === project.revision && findTarget(c, drag.targets)) {
        schedule()
        return
      }
      clearCandidate()
      if (bounds) {
        const tolerance = 8 / zoom
        const { width, height } = sizeOf(c)
        removeOnDrop =
          c.x + width < bounds.left - tolerance ||
          c.x > bounds.right + tolerance ||
          c.y + height < bounds.top - tolerance ||
          c.y > bounds.bottom + tolerance
        if (removeOnDrop && !bounds.stack) detaching.add(c.id)
        if (removeOnDrop) dropHint = bounds.stack ? m.editor_remove_stack() : m.editor_remove_group()
      }
    }
    if (drag.type === 'marquee' && drag.origin) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return
      focused = false
      const left = Math.min(drag.origin.x, mouse.x),
        right = Math.max(drag.origin.x, mouse.x)
      const top = Math.min(drag.origin.y, mouse.y),
        bottom = Math.max(drag.origin.y, mouse.y)
      const hits = new Set(drag.additive ? drag.initial : [])
      if (drag.additive && anchorId && anchorId === selected)
        for (const id of membersOf(anchorId)) hits.add(id)
      for (const item of visibleCards) {
        const c = node(item)
        const { width, height } = sizeOf(c)
        if (c.x > right || c.x + width < left || c.y > bottom || c.y + height < top) continue
        const stack = stackByRepresentative.get(c.id)
        if (stack) for (const id of stack.pageIds) hits.add(id)
        else hits.add(c.id)
      }
      // Only invalidate the rail and layout tools when a card crosses the boundary.
      if (marked.size !== hits.size || selectedIds.some((id) => !hits.has(id))) selectedIds = [...hits]
    }
    schedule()
  }
  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return
    if (e.type === 'pointercancel') {
      cancelMove()
      return
    }
    if (drag.group || queuedMove || moved.size || drag.type === 'marquee' || drag.type === 'pan') move(e)
    queuedMove = undefined
    const dest = drag.type === 'link' ? hit(point(e)) : undefined
    const tap = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3
    if (tap && drag.pick) pickPages?.(drag.pick.ids, drag.pick.groupId)
    if (tap && !moved.size && drag.node && drag.type === 'move') {
      if (drag.toggleOnTap) toggleSelection(drag.node.id)
      else if (selecting && !drag.additive) {
        stopSelecting()
        anchorId = drag.node.id
        select(drag.node.id)
      }
    }
    if (drag.type === 'marquee' && pickPages) {
      if (!tap && selectedIds.length) pickPages(selectedIds)
      stopSelecting()
    } else if (drag.type === 'marquee') {
      if (tap) selectedIds = drag.additive ? drag.initial! : []
      if (!tap || !drag.additive) anchorId = undefined
      selecting = selectedIds.length > 0
    }
    if (drag.type === 'link' && dest && dest.id !== drag.node?.id) link(drag.node!.id, dest.id)
    if (drag.group) {
      const { group, cards, revision } = drag
      if (!group.started && group.label) switchGroup(group.id)
      else if (
        moved.size &&
        revision === project.revision &&
        cards!.some((c) => moved.get(c.id)!.x !== c.x || moved.get(c.id)!.y !== c.y)
      ) {
        autoFit = false
        persist([...moved.values()], revision)
      }
    } else if (moved.size && !tap && (!drag.targets || drag.revision === project.revision)) {
      const card = moved.get(drag.node!.id)!
      if (preview) {
        releasing = true
        motion.release(card)
        void transfer(preview.drop, preview.draft)
        if (autoFit)
          void tick().then(() => {
            if (autoFit && !drag) frameCards(visibleCards, true, true)
          })
      } else if (removeOnDrop) {
        autoFit = false
        pendingDrops.set(card.id, card)
        void detach(card.id, { x: card.x, y: card.y }).finally(() => {
          if (pendingDrops.get(card.id) === card) {
            detaching.delete(card.id)
            pendingDrops.delete(card.id)
          }
          schedule()
        })
      } else if (!dropHint) {
        autoFit = false
        persist([...moved.values()])
      }
    }
    if (drag.node && !pendingDrops.has(drag.node.id)) detaching.delete(drag.node.id)
    drag = undefined
    clearCandidate()
    moved = new Map()
    updateCursor()
    schedule()
  }
  function wheel(e: WheelEvent) {
    if (focused) return
    if (drag) {
      e.preventDefault()
      return
    }
    if (e.target !== canvas && !(e.target instanceof Element && e.target.closest('[data-group-labels]')))
      return
    e.preventDefault()
    camera = undefined
    if (e.ctrlKey || e.metaKey || (!e.deltaX && !e.shiftKey)) {
      const rect = host.getBoundingClientRect()
      scale(Math.exp(-e.deltaY * 0.003), e.clientX - rect.left, e.clientY - rect.top)
    } else {
      focused = false
      autoFit = false
      x -= e.deltaX || e.deltaY
      y -= e.deltaX ? e.deltaY : 0
      schedule()
    }
  }
  $effect(() => {
    project.revision
    route
    pickPages
    selected
    selectedIds
    selecting
    flow
    edges
    showNames
    schedule()
  })
  const align: ApplyLayout = async (revision, changes) => {
    if (changes.length) await arrange(revision, changes)
    await tick()
    fit()
  }
  onMount(() => {
    alive = true
    const ctx: CanvasWithHtml | null = canvas.getContext('2d')
    if (typeof ctx?.drawElementImage === 'function') {
      canvas.setAttribute('content', 'drawable')
      supportsCanvasHtml = (canvas as HTMLCanvasElement & { content?: string }).content === 'drawable'
    }
    const refreshNativePreview = (event: Event) => {
      const changed = (event as Event & { changedElements?: Element[] }).changedElements
      if (changed && [...nativeFrames.values()].some((element) => changed.includes(element))) schedule()
    }
    if (supportsCanvasHtml) canvas.addEventListener('paint', refreshNativePreview)
    function resizeBoard() {
      const width = host.clientWidth, height = host.clientHeight
      if (!width || !height) return
      const ratio = Math.min(devicePixelRatio, 2)
      const pixelsX = Math.round(width * ratio), pixelsY = Math.round(height * ratio)
      const dw = width - w, dh = height - h
      if (!dw && !dh && canvas.width === pixelsX && canvas.height === pixelsY) return
      w = width
      h = height
      canvas.width = pixelsX
      canvas.height = pixelsY
      if (focused) focus(selected)
      else if (autoFit) fit()
      else {
        x += dw / 2
        y += dh / 2
      }
      // A canvas resize clears the backing store before paint.
      cancelAnimationFrame(raf)
      draw()
    }
    // Hydrated markup already has its layout. Start visible requests now instead
    // of waiting for the observer's first delivery on the next paint.
    resizeBoard()
    const observer = new ResizeObserver(resizeBoard)
    observer.observe(host)
    host.addEventListener('wheel', wheel, { passive: false })
    return () => {
      alive = false
      observer.disconnect()
      cancelAnimationFrame(raf)
      host.removeEventListener('wheel', wheel)
      canvas.removeEventListener('paint', refreshNativePreview)
      thumbnails.clear()
      previewSources.updateVisible([])
    }
  })
</script>

<svelte:window
  onkeyup={(event) => {
    if (event.code === 'Space') hand(false)
  }}
  onblur={blur}
/>

<div class="board" bind:this={host}>
  {#if !focused}
    <div class="board-previews" inert>
      {#each liveNodes as item (item.key)}
        {@const content = previewSources.active.get(item.key)}
        {#if content && !useCanvasHtml(item.key, content)}
          {@const size = getPageFormat(project, content)}
          <div
            class="board-preview"
            style:width={size.width + 'px'}
            style:height={size.height + 'px'}
            style:transform={`translate(${item.x}px, ${item.y}px) scale(${item.width / size.width}, ${item.height / size.height})`}
            style:opacity={item.opacity}
            style:z-index={item.paintIndex}
          >
            <Preview
              slide={content}
              {size}
              onRender={(ready) => {
                if (ready) overlayReady.add(item.key)
                else overlayReady.delete(item.key)
                schedule()
              }}
            />
          </div>
        {/if}
      {/each}
    </div>
  {/if}
  <canvas
    aria-label={m.editor_board()}
    bind:this={canvas}
    onpointerdown={down}
    onpointermove={track}
    use:contextTrigger={showMenu}
    tabindex={focused ? -1 : 0}
    aria-haspopup={focused ? undefined : 'menu'}
    onpointerup={up}
    onpointercancel={up}
    onlostpointercapture={(e) => {
      if (drag?.pointerId === e.pointerId) cancelMove()
    }}
    ondblclick={(e) => {
      if (focused || selecting || spaceHeld || pickPages) return
      const c = hit(point(e))
      if (c) {
        select(c.id)
        focus(c.id)
      } else if (!frameAt(e.offsetX, e.offsetY)) fit()
    }}
  >
    {#if !focused}
      {#each liveNodes as item (item.key)}
        {@const content = previewSources.active.get(item.key)}
        {#if content && useCanvasHtml(item.key, content)}
          <CanvasSlidePreview slide={content} size={getPageFormat(project, content)} onRender={(element, ready) => {
            if (!element.isConnected) return
            if (ready) nativeFrames.set(item.key, element)
            else nativeRejected.add(item.key)
            schedule()
          }} />
        {/if}
      {/each}
    {/if}
  </canvas>
  {#if !focused && frames.length}
    <GroupLabels {frames} context={showGroupMenu} {filterGroups} ranks={route && flow ? groupRanks : undefined} picking={!!pickPages} grab={down} activeGroupId={layoutProject.activeGroupId} {switchGroup} />
  {/if}
  {#if focused}
    <button
      class="overview focus-action"
      aria-keyshortcuts="Escape"
      title={m.editor_back_to_board() + ' (Esc)'}
      onclick={fit}
    >
      <LayoutGrid size={16} />{m.editor_back_to_board()}
    </button>
    <div
      class="focused"
      style:--focus-offset={focusOffset + 'px'}
      style:width={previewWidth + 'px'}
      style:aspect-ratio={`${previewSize.width} / ${previewSize.height}`}
    >
      <button
        class="copy-id focus-action"
        aria-label={m.editor_copy_slide_id()}
        title={m.editor_copy_slide_id()}
        onmousedown={(event) => event.preventDefault()}
        onclick={() => copyId(selected)}
      >
        <Copy size={16} />{m.editor_copy_id()}
      </button>
      {#if selected === slide?.id && (inline?.saving || slideMatchesSelection)}
        {#key slide.id}
          <Preview {slide} {inline} size={previewSize} revealWhenReady {onFilesDragOver} {onFilesDrop} />
        {/key}
      {/if}
      <div class="slide-nav">
        <button
          class="focus-action"
          aria-label={m.editor_previous_slide()}
          title={m.editor_previous_slide() + ' (←)'}
          disabled={!inline?.previous}
          onclick={inline?.previous}
        >
          <ChevronLeft size={16} /><span>{m.editor_previous()}</span>
        </button>
        <button
          class="focus-action"
          aria-label={m.editor_next_slide()}
          title={m.editor_next_slide() + ' (→)'}
          disabled={!inline?.next}
          onclick={inline?.next}
        >
          <span>{m.editor_next()}</span><ChevronRight size={16} />
        </button>
      </div>
    </div>
  {/if}
  {#if dropHint}<span class="drop-hint" role="status">{dropHint}</span>{/if}
  {#if !focused}
    <div class="controls row" role="group" aria-label={m.editor_board_tools()}>
      <BoardTools
        bind:this={tools}
        {project}
        {pageIds}
        {selecting}
        bind:showNames
        {stopSelecting}
        bind:flow
        canShowFlow={!!route}
        picking={!!pickPages}
        {focused}
        visibleCount={visibleCards.length}
        {selectedIds}
        {arrangeSelection}
        {selectedCards}
        {stackAction}
        {insert}
        applyLayout={align}
      />
      {#if visibleCards.length}
        <span class="divider"></span>
        <BoardZoom
          {zoom}
          {minZoom}
          {maxZoom}
          {scale}
          {fit}
          {fitSelection}
          {selecting}
          canFrame={!selecting || selectedIds.length > 0}
        />
      {/if}
    </div>
  {/if}
  {#if pickActions}
    <div class="selection-status row" role="group" aria-label={m.editor_edit_composition()}>
      {@render pickActions()}
    </div>
  {:else if selecting}
    <div class="selection-status row" role="group" aria-label={m.editor_multi_select()}>
      <span aria-live="polite">{m.editor_selection_count({ count: selectedIds.length })}</span>
      {#if selectedIds.length < pageIds.size}
        <button onclick={() => (selectedIds = [...pageIds])}>{m.editor_select_all()}</button>
      {/if}
      <button class="finish" onclick={stopSelecting}>{m.editor_deselect()}</button>
    </div>
  {/if}
</div>

<style>
  .board,
  canvas {
    width: 100%;
    height: 100%;
    position: relative;
    display: block;
    touch-action: none;
  }
  .board {
    border-radius: inherit;
    container-type: size;
    overflow: hidden;
  }
  canvas {
    cursor: default;
    border-radius: inherit;
  }
  canvas:focus-visible {
    outline: 2px solid #17181a38;
    outline-offset: -2px;
  }
  .board-previews {
    position: absolute;
    inset: 0;
    z-index: 0;
    pointer-events: none;
  }
  .board-preview {
    position: absolute;
    inset: 0 auto auto 0;
    transform-origin: 0 0;
  }
  .focused {
    position: absolute;
    top: calc(50% + var(--focus-offset));
    left: 50%;
    transform: translate(-50%, -50%);
    pointer-events: none;
  }
  .overview {
    position: absolute;
    top: 6px;
    left: 10px;
    z-index: 1;
  }
  .copy-id {
    position: absolute;
    bottom: calc(100% + 4px);
    right: 0;
  }
  .slide-nav {
    position: absolute;
    top: calc(100% + 10px);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    justify-content: space-between;
    width: min(100cqw - 12px, max(100%, 480px));
    pointer-events: none;
  }
  .focus-action {
    pointer-events: auto;
    color: #63646d;
    font-size: 13px;
    gap: 6px;
    padding-inline: 10px;
    transition: background-color 120ms ease, color 120ms ease;
  }
  .copy-id,
  .slide-nav button {
    min-height: 40px;
    min-width: 44px;
    gap: 4px;
  }
  .focus-action:focus-visible {
    color: var(--accent);
    background: white;
  }
  @media (hover: hover) and (pointer: fine) {
    .focus-action:enabled:hover {
      color: var(--accent);
      background: white;
    }
  }
  @container (max-width: 480px) {
    .copy-id,
    .slide-nav button {
      min-height: 44px;
    }
    .slide-nav span:not(:lang(ko)) {
      display: none;
    }
  }
  @container (max-width: 319px) {
    .slide-nav span {
      display: none;
    }
  }
  @container (max-width: 600px) and (min-height: 400px) {
    .focused:has(:global(.canvas-panel)) {
      /* Leave the bottom half for the inspector, with navigation below the resized slide. */
      top: 48px;
      transform: translateX(-50%);
      max-height: calc(50cqh - 46px);
      background: #f7f7f9;
      box-shadow: 0 0 0 100vmax #f7f7f9;
    }
  }
  .drop-hint {
    position: absolute;
    bottom: 72px;
    left: 50%;
    transform: translateX(-50%);
    border-radius: 8px;
    background: #202124;
    color: white;
    padding: 8px 12px;
    font-size: 13px;
    max-width: calc(100% - 24px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
  }
  .controls {
    --tool-blue: #0875e1;
    --tool-hover: #0565c6;
    --ease: cubic-bezier(0.23, 1, 0.32, 1);
    --button-size: 36px;
    --button-radius: 10px;
    position: absolute;
    bottom: 15px;
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    background: #fff;
    border-radius: calc(var(--button-radius) + 4px);
    padding: 4px;
    gap: 2px;
    box-shadow:
      0 4px 18px #1314290d,
      0 1px 4px #1314290a,
      0 0 0 1px #13142906;
    color: #484851;
  }
  .controls :global(.tool) {
    position: relative;
    padding: 0 var(--tool-padding, 0px);
    min-width: var(--tool-width, var(--button-size));
    min-height: var(--button-size);
    border-radius: var(--button-radius);
    transition:
      transform 120ms var(--ease),
      background-color 110ms ease,
      color 110ms ease;
    touch-action: manipulation;
  }
  .controls :global(.tool:focus-visible) {
    z-index: 1;
  }
  .controls :global(.tool:enabled:active:not(:focus-visible)) {
    transform: scale(0.95);
  }
  .controls :global(.tool:is([aria-pressed='true'], [aria-expanded='true'])) {
    background: var(--tool-blue);
    color: white;
  }
  @media (hover: hover) and (pointer: fine) {
    .controls :global(.tool:is([aria-pressed='true'], [aria-expanded='true']):enabled:hover) {
      background: var(--tool-hover);
      color: white;
    }
  }
  .controls:not(:has(:global([aria-expanded='true']))) :global([data-tip]::after) {
    content: attr(data-tip);
    position: absolute;
    bottom: calc(100% + 11px);
    left: var(--tip-left, 50%);
    width: max-content;
    max-width: min(190px, 65cqw);
    white-space: normal;
    transform: translateX(var(--tip-offset, -50%));
    padding: 6px 9px;
    background: #26262b;
    color: white;
    font-size: 12px;
    font-weight: 510;
    line-height: 1.35;
    border-radius: 7px;
    pointer-events: none;
    visibility: hidden;
  }
  .controls:not(:has(:global([aria-expanded='true']))) :global([data-tip]:focus-visible::after) {
    visibility: visible;
  }
  @media (hover: hover) and (pointer: fine) {
    .controls:not(:has(:global([aria-expanded='true']))) :global([data-tip]:hover:not(:active)::after) {
      visibility: visible;
      transition: visibility 0s 320ms;
    }
  }
  .selection-status {
    flex-wrap: wrap;
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100% - 8px);
    width: max-content;
    padding: 2px 6px;
    border-radius: 12px;
    background: white;
    box-shadow:
      0 2px 12px #1314290d,
      0 0 0 1px #13142906;
    font-size: 13px;
    font-weight: 600;
    gap: 3px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .selection-status span {
    margin-right: auto;
    padding-left: 4px;
  }
  .selection-status button {
    font-size: 13px;
    padding: 0 8px;
    color: #52525c;
  }
  .selection-status .finish {
    color: var(--accent);
    font-weight: 650;
  }
  .divider {
    height: 17px;
    width: 1px;
    background: #e5e5eb;
    margin: 0 5px;
  }
  @container (max-width: 410px) {
    .controls {
      --button-size: 32px;
      --button-radius: 9px;
      gap: 1px;
    }
    .divider {
      margin: 0 3px;
    }
  }
  @container (max-width: 320px) {
    .controls {
      --button-size: 30px;
    }
    .controls :global(.tools > button:first-child) {
      --tip-left: 0;
      --tip-offset: 0;
    }
    .controls :global(.fit) {
      --tip-left: 100%;
      --tip-offset: -100%;
    }
  }
  @container (max-width: 300px) {
    .controls {
      --button-size: 28px;
    }
  }
  @media (prefers-contrast: more) {
    .controls {
      outline: 1px solid currentColor;
    }
  }
</style>
