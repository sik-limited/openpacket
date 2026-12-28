<script lang="ts">
  import type { ThumbnailSources } from '../../board/thumbnail-sources'
  import { getPageFormat } from '../../../page-format'
  import { m } from '#lib/paraglide/messages.js'
  import { contextTrigger, type MenuAnchor } from '../../../ui/context-trigger'
  import { flip } from 'svelte/animate'
  import { railSections, type ProjectRegions } from '../group-regions'
  import { insertionRange, orderZones } from '../group-order'
  import { Plus, Minus } from '@lucide/svelte'
  import { editorThumb } from '../../../client'
  import type { Card, Project } from '../../../types'
  import { railDrop, type RailEdit } from '../rail-drop'
  import { createVerticalSort } from '../../../ui/vertical-sort.svelte'

  let {
    railImage,
    project,
    submission,
    groupLayout,
    cards,
    current,
    selecting,
    selected,
    busy,
    choose,
    preview,
    commit,
    remove,
    context,
    add
  }: {
    railImage: ThumbnailSources['railImage']
    project: Project
    submission?: { order: string[]; reorder: (pageId: string, index: number) => void }
    groupLayout: ProjectRegions
    cards: Map<string, Card>
    current: string
    selecting: boolean
    selected: Set<string>
    busy: boolean
    choose: (id: string, shift: boolean) => void
    preview: (edit?: RailEdit) => void
    commit: (edit: RailEdit) => void
    remove: (id: string) => void
    context: (anchor: MenuAnchor, id: string, copyOnly: boolean) => void
    add: (index: number) => void
  } = $props()

  const order = $derived(submission?.order ?? project.order)
  const sections = $derived(submission ? [{ group: undefined, start: 0, ids: order }] : railSections(project, groupLayout))
  const zones = $derived(orderZones(project))
  const sectionById = $derived(
    new Map(sections.flatMap((section) => section.ids.map((id) => [id, section.group?.id] as const)))
  )
  const loose = $derived.by(() => {
    if (submission || !project.slideGroups.length) return []
    const assigned = new Set(project.slideGroups.flatMap((g) => g.order))
    return project.pages.filter((c) => !c.archived && !assigned.has(c.id) && !sectionById.has(c.id))
  })
  const railIds = $derived([...order, ...loose.map((c) => c.id)])
  // Every slide is listed: the active group stays editable in place, the other groups are shown
  // around it in their saved order and open their slide on click.
  const activeIndex = $derived(project.slideGroups.findIndex((g) => g.id === project.activeGroupId))
  const otherGroups = $derived(
    submission
      ? { before: [], after: [] }
      : {
          before: project.slideGroups.slice(0, Math.max(activeIndex, 0)),
          after: project.slideGroups.slice(activeIndex + 1).filter((g) => g.id !== project.activeGroupId)
        }
  )
  const visible = (ids: string[]) => ids.filter((id) => cards.has(id))
  // A slide shared by several groups gets its DOM id (used to scroll it into view) only once.
  const anchors = $derived.by(() => {
    const taken = new Set(railIds),
      owners = new Map<string, string>()
    for (const group of [...otherGroups.before, ...otherGroups.after])
      for (const id of group.order)
        if (!taken.has(id)) {
          taken.add(id)
          owners.set(id, group.id)
        }
    return owners
  })
  const emptyGroup = $derived(
    !submission && project.slideGroups.find(
      (g) => g.id === project.activeGroupId && g.emptySlot && !sections.some((s) => s.group?.id === g.id)
    )
  )
  const insertion = $derived(insertionRange(project, zones))
  const stackIds = $derived(
    new Map(project.stacks?.flatMap((stack) => stack.pageIds.map((id) => [id, stack.id] as const)))
  )
  function canInsert(i: number) {
    const stack = stackIds.get(project.order[i])
    return (
      i > 0 &&
      i >= insertion.first &&
      i <= insertion.end &&
      (!stack || stack !== stackIds.get(project.order[i - 1]))
    )
  }
  let release: { id: string; x: number; y: number } | undefined
  function settle(node: HTMLElement, rects: { from: DOMRect; to: DOMRect }, id: string) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return { duration: 0 }
    const { from, to } = rects
    if (release?.id === id) {
      const tile = node.querySelector('.tile')!
      const box = tile.getBoundingClientRect()
      const start = new DOMRect(release.x, release.y - (box.top - to.top), to.width, to.height)
      release = undefined
      return flip(node, { from: start, to }, { duration: 195 })
    }
    if (Math.max(from.bottom, to.bottom) < 0 || Math.min(from.top, to.top) > innerHeight)
      return { duration: 0 }
    return flip(node, rects, { duration: 175 })
  }
  function settleDrop(id: string, point: { x: number; y: number }) {
    release = { id, ...point }
    requestAnimationFrame(() => { release = undefined })
  }
  const sort = createVerticalSort({
    ids: () => railIds,
    disabled: () => selecting || busy,
    revision: () => project.revision,
    clearPreview: () => preview(),
    resolve: (target) => {
      const { id, gap, outside } = target
      if (submission) {
        if (outside || target.to === order.indexOf(id)) return
        return { gap, drop: (point) => {
          settleDrop(id, point)
          submission?.reorder(id, target.to)
        } }
      }
      if (outside && stackIds.has(id)) return { removing: true, drop: () => remove(id) }
      try {
        const edit = railDrop(project, target, sectionById.get(id))
        if (!edit) return
        const removing = edit.name === 'detach_page'
        return {
          gap: removing ? undefined : gap,
          removing,
          preview: () => preview(edit),
          drop: (point) => {
            if (edit.name === 'set_order') settleDrop(id, point)
            commit(edit)
          }
        }
      } catch (error) {
        return { blocked: (error as Error).message }
      }
    }
  })
  const from = $derived(sort.dragging ? railIds.indexOf(sort.dragging) : -1)
  const gap = $derived(sort.gap ?? -1)
  const downward = $derived(from >= 0 && gap > from)
  const draggingLoose = $derived(from >= project.order.length)
  const inStack = $derived(project.stacks?.some((s) => s.pageIds.includes(sort.dragging ?? '')))
</script>

{#snippet tile(card: Card, i?: number)}
  {@const id = card.id}
  {@const size = getPageFormat(project, card)}
  <button
    class="tile"
    id={(submission ? 'submission-slide-' : 'slide-') + id}
    use:sort.item={id}
    class:selected={selecting ? selected.has(id) : current === id}
    class:source={sort.dragging === id}
    class:lift={i !== undefined && gap >= 0 && downward && i > from && i < gap}
    class:lower={i !== undefined && gap >= 0 && !downward && i >= gap && i < from}
    aria-current={!selecting && current === id ? 'true' : undefined}
    aria-pressed={selecting ? selected.has(id) : undefined}
    aria-haspopup="menu"
    use:contextTrigger={(anchor) => context(anchor, id, !!submission)}
    onclick={(event) => choose(id, event.shiftKey)}
    title={card.title}
  >
    <span aria-hidden={i === undefined}>{i === undefined ? '–' : i + 1}</span>
    <span
      class="thumbnail"
      data-title={card.title}
      class:portrait={size.height > size.width}
      style:aspect-ratio={`${size.width} / ${size.height}`}
      style:--portrait-width={Math.min(136, (176 * size.width) / size.height) + 'px'}
    >
      <img use:railImage={editorThumb(project, card)} alt={card.title} draggable="false" />
    </span>
  </button>
{/snippet}

{#snippet still(card: Card, n: number, groupId: string)}
  {@const id = card.id}
  {@const size = getPageFormat(project, card)}
  <button
    class="tile"
    aria-haspopup="menu"
    use:contextTrigger={(anchor) => context(anchor, id, true)}
    id={anchors.get(id) === groupId ? 'slide-' + id : undefined}
    class:selected={selecting ? selected.has(id) : current === id}
    aria-current={!selecting && current === id ? 'true' : undefined}
    aria-pressed={selecting ? selected.has(id) : undefined}
    onclick={(event) => choose(id, event.shiftKey)}
    title={card.title}
  >
    <span>{n + 1}</span>
    <span
      class="thumbnail"
      data-title={card.title}
      class:portrait={size.height > size.width}
      style:aspect-ratio={`${size.width} / ${size.height}`}
      style:--portrait-width={Math.min(136, (176 * size.width) / size.height) + 'px'}
    >
      <img use:railImage={editorThumb(project, card)} alt={card.title} draggable="false" />
    </span>
  </button>
{/snippet}

{#snippet otherGroup(group: Project['slideGroups'][number])}
  {@const ids = visible(group.order)}
  {#if ids.length}
    <div class="run grouped other" role="group" aria-label={group.name}>
      <span class="group-name single" title={group.name} aria-hidden="true">{group.name}</span>
      {#each ids as id, n (id)}
        <div class="rail-item">
          <div class="slot"></div>
          {@render still(cards.get(id)!, n, group.id)}
        </div>
      {/each}
    </div>
  {/if}
{/snippet}

<div class="rail" use:sort.container class:dragging={!!sort.dragging} class:downward>
  {#each otherGroups.before as group (group.id)}{@render otherGroup(group)}{/each}
  {#each sections as section}
    <div
      class="run"
      data-sort-zone={section.group?.id}
      class:receiving={gap >= 0 &&
        !!section.group &&
        gap >= section.start &&
        gap <= section.start + section.ids.length}
      class:leaving={sort.removing && section.ids.includes(sort.dragging ?? '')}
      class:grouped={!!section.group}
      class:active={!!section.group && section.group.id === project.activeGroupId}
      role={section.group ? 'group' : undefined}
      aria-label={section.group?.name}
    >
      {#if section.group}
        <span class="group-name single" title={section.group.name} aria-hidden="true">
          {section.group.name}
        </span>
      {/if}
      {#each section.ids as id, offset (id)}
        {@const i = section.start + offset}
        {@const card = cards.get(id)!}
        <div class="rail-item" animate:settle={id}>
          <div class="slot" class:target={sort.gap === i}>
            {#if !submission && !selecting && canInsert(i)}
              <button
                class="insert"
                aria-label={m.editor_add_after({ position: i })}
                disabled={busy}
                onclick={() => add(i)}
              >
                <span><Plus size={13} />{m.editor_add()}</span>
              </button>
            {/if}
          </div>
          {@render tile(card, i)}
        </div>
      {/each}
    </div>
  {/each}
  {#if emptyGroup}
    <div class="vacancy" data-sort-zone={emptyGroup.id}>{emptyGroup.name}</div>
  {/if}
  {#if !selecting}
    <div class="slot" class:target={sort.gap === order.length}></div>
  {/if}
  {#if !submission && !selecting}
    <button
      class="append"
      aria-label={m.editor_add_slide()}
      title={m.editor_add_slide()}
      disabled={busy}
      onclick={() => add(insertion.end)}
    >
      <Plus size={21} />
    </button>
  {/if}
  {#each otherGroups.after as group (group.id)}{@render otherGroup(group)}{/each}
  {#if loose.length}
    <div class="loose" role="group" aria-label={m.editor_ungrouped()} class:over={sort.removing}>
      <span class="group-name">{m.editor_ungrouped()}</span>
      {#each loose as card (card.id)}
        {@render tile(card)}
      {/each}
    </div>
  {/if}
</div>

{#if !submission && sort.dragging && !draggingLoose && project.order.length > 1}
  <div class="library outside" class:over={sort.removing} use:sort.removeTarget>
    <Minus size={16} />{inStack ? m.editor_remove_stack() : m.editor_remove_group()}
  </div>
{/if}

{#if sort.dragging && sort.blocked}<div role="status" class="boundary">{sort.blocked}</div>{/if}

<style>
  .library {
    white-space: normal;
    line-height: 1.2;
    margin: 8px 14px 0;
    background: #f6f6f8;
    flex: 0 0 39px;
    border-radius: 9px;
  }
  .outside {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 5px;
    font-size: 13px;
    font-weight: 580;
    transition:
      background-color 120ms,
      color 120ms;
  }
  .outside.over {
    color: white;
    background: var(--green);
  }
  .boundary {
    position: fixed;
    bottom: 68px;
    left: 12px;
    pointer-events: none;
    padding: 7px 10px;
    color: white;
    background: #252629;
    font-size: 12px;
    border-radius: 8px;
    z-index: 4;
  }

  .rail {
    --gap: 18px;
    position: relative;
    overflow-anchor: none;
    flex: 1;
    min-height: 0;
    padding: 0 20px 6px 8px;
    overflow: hidden auto;
    scrollbar-width: thin;
    overscroll-behavior: contain;
  }
  .run.grouped {
    position: relative;
    isolation: isolate;
    margin-top: 12px;
    --gap: 14px;
  }
  .grouped.receiving::before,
  .vacancy {
    background: #dcf3e6;
    box-shadow: inset 0 0 0 1.5px #55ab80;
  }
  .vacancy {
    margin: 12px 0;
    padding: 14px 8px;
    border-radius: 10px;
    color: var(--green);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .loose {
    display: grid;
    gap: 12px;
    margin-top: 14px;
    padding-bottom: 5px;
  }
  .loose.over .group-name {
    color: var(--green);
  }
  .loose .tile:not(.selected, .source) {
    opacity: 0.76;
  }
  .grouped + .grouped {
    margin-top: 18px;
  }
  .grouped::before {
    content: '';
    position: absolute;
    inset: 0 -7px -7px -4px;
    border-radius: 12px;
    background: var(--subtle);
    z-index: -1;
    transition:
      background-color 120ms,
      box-shadow 120ms;
  }
  .grouped:has(.rail-item:last-child .lower)::before {
    bottom: -20px;
  }
  .grouped:has(.rail-item:last-child .lower) + .slot + .append {
    transform: translateY(13px);
  }
  .grouped.active:where(:not(.leaving, .receiving))::before {
    background: #e8f6ee;
  }
  .group-name {
    display: block;
    padding: 7px 2px 0 var(--gutter);
    font-size: 11.5px;
    line-height: 15px;
    font-weight: 650;
    color: #525362;
  }
  .active .group-name {
    color: var(--green);
  }
  :where(.grouped .rail-item:first-of-type) .slot {
    --gap: 10px;
  }
  .grouped .insert span {
    background: white;
  }
  .rail,
  .tile {
    --gutter: 28px;
  }
  .tile {
    display: grid;
    grid-template-columns: calc(var(--gutter) - 7px) minmax(0, 1fr);
    width: 100%;
    padding: 0;
    align-items: start;
    scroll-margin-block: var(--gap);
    user-select: none;
    transition:
      transform 155ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 110ms ease;
  }
  .tile:not(:disabled):hover {
    background: transparent;
  }
  .tile > span:first-child {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    font-weight: 470;
    color: #82828a;
    padding-top: 4px;
  }
  .tile.selected > span:first-child {
    color: var(--accent);
    font-weight: 700;
  }
  .thumbnail {
    position: relative;
    display: block;
    border-radius: 8px;
    overflow: hidden;
    background: white;
  }
  .thumbnail.portrait {
    width: min(100%, var(--portrait-width));
  }
  .thumbnail:not(:has(img[src]))::before {
    content: attr(data-title);
    position: absolute;
    inset-inline: 10px;
    top: 50%;
    transform: translateY(-50%);
    font-size: 11px;
    color: #64646c;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
  }
  img:not([src]) { opacity: 0; }
  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
  .thumbnail::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 1px #16161b13;
    pointer-events: none;
  }
  .tile:not(:disabled):not(.selected):not(:focus-visible):hover .thumbnail::after {
    box-shadow: inset 0 0 0 2px #16161b26;
  }
  .tile:focus-visible {
    outline: none;
  }
  .tile.selected .thumbnail::after,
  .tile:focus-visible .thumbnail::after {
    box-shadow:
      inset 0 0 0 2px var(--accent),
      inset 0 0 0 4px white;
  }
  .tile:focus-visible > span:first-child {
    text-decoration: underline;
  }
  .tile.lift {
    transform: translateY(-13px);
  }
  .tile.lower {
    transform: translateY(13px);
  }
  .tile.source {
    transform: scale(0.94);
    opacity: 0.28;
  }
  .slot {
    position: relative;
    height: var(--gap);
  }
  .run:first-child .rail-item:first-child .slot {
    height: 14px;
  }
  .slot::before {
    opacity: 0;
    transition:
      opacity 90ms ease,
      transform 155ms cubic-bezier(0.22, 1, 0.36, 1);
    pointer-events: none;
    content: '';
    position: absolute;
    inset-inline: 0;
    top: calc(50% - 1px);
    height: 2px;
    border-radius: 999px;
    background: var(--accent);
  }
  .slot.target::before {
    opacity: 1;
    transform: translateY(6.5px);
  }
  .downward .slot.target::before {
    transform: translateY(-6.5px);
  }
  .tile:global([data-sort-preview]) {
    border-radius: 7px;
    background: #fff;
    overflow: hidden;
  }
  .tile:global([data-sort-preview]) .thumbnail::after {
    box-shadow: none;
  }
  .tile:global([data-sort-preview]) span {
    color: #17181a;
  }
  .insert {
    position: absolute;
    inset: 0;
    width: 100%;
    padding: 0;
    min-height: 0;
    color: var(--accent);
    opacity: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .insert span {
    display: flex;
    width: 100%;
    align-items: center;
    justify-content: center;
    gap: 4px;
    background: #f2f2f4;
    border-radius: 7px;
    min-height: 30px;
    font-size: 12px;
    font-weight: 560;
  }
  .insert:not(:disabled):hover,
  .insert:focus-visible {
    background: transparent;
  }
  .slot:has(.insert:focus-visible) {
    height: 44px;
  }
  .insert:focus-visible {
    opacity: 1;
    outline-offset: -5px;
  }
  @media (hover: hover) and (pointer: fine) {
    .rail:not(.dragging) .slot:has(.insert:enabled) {
      transition: height 145ms cubic-bezier(0.23, 1, 0.32, 1);
    }
    .rail:not(.dragging) .slot:has(.insert:enabled):hover {
      height: 44px;
      transition-delay: 95ms;
    }
    .rail:not(.dragging) .insert:enabled {
      pointer-events: auto;
      transition: opacity 75ms ease;
    }
    .rail:not(.dragging) .slot:hover .insert:enabled {
      opacity: 1;
      transition-delay: 125ms;
    }
    .insert:active span {
      background: #e7e7eb;
    }
  }
  .dragging .insert {
    visibility: hidden;
  }
  @media (hover: none) {
    .slot:has(.insert) {
      height: 30px;
    }
    .insert:enabled {
      opacity: 1;
      pointer-events: auto;
    }
    .insert span {
      width: 34px;
      min-height: 20px;
      font-size: 0;
      gap: 0;
    }
  }
  .append {
    margin-left: var(--gutter);
    transition: transform 155ms cubic-bezier(0.22, 1, 0.36, 1);
    width: calc(100% - var(--gutter));
    min-height: 38px;
    border-radius: 7px;
    background: var(--subtle);
    color: var(--muted);
  }
  .append:not(:disabled):hover {
    color: var(--accent);
    background: #e9e9ec;
  }
  @media (prefers-reduced-motion: reduce) {
    .grouped::before,
    .tile,
    .append {
      transition: none;
    }
  }
  @media (max-width: 940px) {
    .run:first-child .rail-item:first-child .slot {
      height: 8px;
    }
    .run.grouped {
      --gap: 13px;
    }
    .library {
      font-size: 13px;
      margin-inline: 10px;
    }
    .rail,
    .tile {
      --gutter: 25px;
    }
    .rail {
      padding-right: 14px;
    }
  }
</style>
