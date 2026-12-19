<script module lang="ts">
  export type Arrangement = 'left' | 'right' | 'top' | 'bottom' | 'horizontal' | 'vertical'
  export type StackAction = (
    name: 'create_board_group' | 'set_board_group_collapsed' | 'remove_board_group' | 'set_pages_locked',
    args: Record<string, unknown>
  ) => Promise<void>
</script>

<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { insertionRange } from '../../sequences/group-order'
  import { tick } from 'svelte'
  import AutoLayout from './AutoLayout.svelte'
  import ContextMenu, { type MenuAction } from '../../../ui/ContextMenu.svelte'
  import type { MenuAnchor } from '../../../ui/context-trigger'
  import { groupLayoutScope, layoutScope, selectionLayoutScope, type ApplyLayout } from '../model/elk-layout'
  import {
    Type,
    Workflow,
    LayoutGrid,
    X,
    ChevronsUpDown,
    Group,
    ListPlus,
    Move,
    Lock,
    LockOpen,
    AlignStartVertical,
    AlignEndVertical,
    AlignEndHorizontal,
    AlignStartHorizontal,
    AlignHorizontalSpaceAround,
    AlignVerticalSpaceAround
  } from '@lucide/svelte'
  import type { Card, Project } from '../../../types'

  let {
    project,
    flow = $bindable(),
    canShowFlow,
    picking = false,
    focused,
    visibleCount,
    applyLayout,
    pageIds,
    selectedIds,
    selecting,
    showNames = $bindable(),
    stopSelecting,
    arrangeSelection,
    selectedCards,
    stackAction,
    insert
  }: {
    project: Project
    flow: boolean
    canShowFlow: boolean
    picking?: boolean
    focused: boolean
    visibleCount: number
    applyLayout: ApplyLayout
    pageIds: Set<string>
    selectedIds: string[]
    selecting: boolean
    showNames: boolean
    stopSelecting: () => void
    arrangeSelection: (action: Arrangement) => void
    selectedCards: () => Card[]
    stackAction: StackAction
    insert: (target: string, index: number) => Promise<void>
  } = $props()

  const uid = $props.id()
  const headings = {
    layout: m.editor_layout(),
    auto: m.editor_auto_layout(),
    group: m.editor_arrange_group(),
    stacks: m.editor_stacks(),
    insert: m.editor_insert_group()
  }
  type Panel = keyof typeof headings
  let panel = $state<Panel | null>(null)
  let root = $state<HTMLDivElement>(),
    popover = $state<HTMLDivElement>(),
    opener = $state<HTMLElement>()
  let keyboard = $state(false)
  let stackName = $state('')
  let targetGroupId = $state('')
  let insertAt = $state(1)
  const checked = $derived(new Set(selectedIds))
  let groupMenu: ContextMenu
  let groupAnchor: MenuAnchor
  let menuGroupId = $state('')
  const groupScope = $derived(menuGroupId ? groupLayoutScope(project, menuGroupId) : undefined)
  const scope = $derived(selecting ? selectionLayoutScope(project, checked) : layoutScope(project, pageIds))
  const canArrange = $derived(!picking && !focused && visibleCount > 1 && (scope?.units.length ?? 0) >= 2)
  const canArrangeGroup = $derived(!picking && !focused && (groupScope?.units.length ?? 0) >= 2)
  const autoScope = $derived(panel === 'group' ? groupScope : scope)
  const inGroup = $derived(new Set(project.order))
  const selectedStacks = $derived(
    project.stacks?.filter((s) => !checked.size || s.pageIds.some((id) => checked.has(id))) ?? []
  )
  const canStack = $derived(
    checked.size >= 2 && !project.stacks?.some((g) => g.pageIds.some((id) => checked.has(id)))
  )
  const selected = $derived(selectedCards())
  const locked = $derived(selected.filter((c) => c.locked).length)
  const unitCount = $derived(
    checked.size -
      (project.stacks ?? []).reduce(
        (n, stack) =>
          n + (stack.collapsed ? Math.max(0, stack.pageIds.filter((id) => checked.has(id)).length - 1) : 0),
        0
      )
  )
  const slideGroup = $derived(project.slideGroups.find((s) => s.id === targetGroupId))
  const maxPosition = $derived(1 + (slideGroup?.order ?? project.baseOrder ?? project.order).length)
  const alignments = [
    ['left', m.editor_align_left(), AlignStartVertical],
    ['right', m.editor_align_right(), AlignEndVertical],
    ['top', m.editor_align_top(), AlignStartHorizontal],
    ['bottom', m.editor_align_bottom(), AlignEndHorizontal],
    ['horizontal', m.editor_space_horizontal(), AlignHorizontalSpaceAround],
    ['vertical', m.editor_space_vertical(), AlignVerticalSpaceAround]
  ] as const
  export function openGroup(anchor: MenuAnchor, id: string) {
    groupAnchor = anchor
    menuGroupId = id
    void groupMenu.open(anchor)
  }
  export function selectionAction(anchor: MenuAnchor, id: string): MenuAction | undefined {
    if (!selecting || !checked.has(id)) return
    return {
      label: m.editor_arrange_selection(),
      icon: LayoutGrid,
      get disabled() {
        return !selecting || !checked.has(id) || !canArrange
      },
      select: () => {
        if (selecting && checked.has(id) && canArrange)
          void openPanel('auto', anchor.trigger, anchor.keyboard)
      }
    }
  }
  function close(restore = false) {
    if (restore) opener?.focus({ preventScroll: true })
    panel = null
  }
  async function show(next: Panel, e: MouseEvent) {
    if (panel === next || (next === 'layout' && panel === 'auto')) return close()
    if (next === 'insert') {
      targetGroupId = project.activeGroupId ?? ''
      insertAt = insertionRange(project).end + 1
    }
    await openPanel(next, e.currentTarget as HTMLButtonElement, e.detail === 0)
  }
  async function openPanel(next: Panel, trigger: HTMLElement, fromKeyboard: boolean) {
    if (next !== 'auto' || panel !== 'layout') opener = trigger
    keyboard = fromKeyboard
    panel = next
    await tick()
    if (!popover || panel !== next) return
    popover.scrollTop = 0
    if (keyboard) popover.focus({ preventScroll: true })
  }
  function outside(e: Event) {
    if (!panel) return
    const path = e.composedPath()
    if (
      !root ||
      !path.includes(root) ||
      path.some((el) => el instanceof HTMLElement && el.hasAttribute('data-dismiss-panel'))
    )
      close()
  }
  function key(e: KeyboardEvent) {
    if (!panel || e.isComposing) return
    if (e.key.startsWith('Arrow')) e.stopPropagation()
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      close(true)
    }
  }
  $effect(() => {
    if (!panel) return
    if (panel === 'auto' || panel === 'group') {
      if (panel === 'group' ? !canArrangeGroup : !canArrange) close()
      return
    }
    if (
      !selecting ||
      (panel === 'stacks' ? !canStack && !selectedStacks.length : checked.size < (panel === 'insert' ? 2 : 1))
    )
      close()
  })
  async function createStack(e: SubmitEvent) {
    e.preventDefault()
    const name = stackName.trim()
    if (!name || checked.size < 2) return
    const pageIds = [...new Set([...project.order, ...checked])].filter((id) => checked.has(id))
    await stackAction('create_board_group', { name, pageIds })
    if (project.stacks?.some((g) => g.name === name && g.pageIds.includes(pageIds[0]))) {
      stackName = ''
      close()
      stopSelecting()
    }
  }
</script>

<svelte:document onpointerdown={outside} onfocusin={outside} onkeydown={key} />

<ContextMenu
  bind:this={groupMenu}
  label={m.editor_group()}
  items={[
    {
      label: m.editor_arrange_group(),
      icon: LayoutGrid,
      disabled: !canArrangeGroup,
      select: () => openPanel('group', groupAnchor.trigger, groupAnchor.keyboard)
    }
  ]}
/>
<div class="tools" bind:this={root}>
  {#if visibleCount || selecting}
    <button
      class="tool"
      data-dismiss-panel
      aria-label={m.editor_show_names()}
      aria-pressed={showNames}
      data-tip={showNames ? m.editor_hide_names() : m.editor_show_names()}
      onclick={() => (showNames = !showNames)}
    >
      <Type size={17} />
    </button>
  {/if}
  {#if !selecting}
    {#if canShowFlow && !focused && visibleCount > 1}
      <button
        class="tool"
        data-dismiss-panel
        data-tip={flow ? m.editor_hide_flow() : m.editor_show_flow()}
        aria-label={m.editor_flow()}
        aria-pressed={flow}
        onclick={() => (flow = !flow)}
      >
        <Workflow size={17} />
      </button>
    {/if}
    {#if canArrange}
      <button
        class="tool"
        data-tip={m.editor_auto_layout()}
        aria-label={m.editor_auto_layout()}
        aria-expanded={panel === 'auto'}
        aria-controls={panel === 'auto' ? uid : undefined}
        onclick={(e) => show('auto', e)}
      >
        <LayoutGrid size={16} />
      </button>
    {/if}
  {:else}
    {#if checked.size}
      <button
        class="tool"
        aria-label={m.editor_layout()}
        data-tip={m.editor_layout_lock()}
        aria-expanded={panel === 'layout' || panel === 'auto'}
        aria-controls={panel === 'layout' || panel === 'auto' ? uid : undefined}
        onclick={(e) => show('layout', e)}
      >
        <Move size={16} />
      </button>
    {/if}
    {#if canStack || selectedStacks.length}
      <button
        class="tool"
        aria-label={m.editor_stacks()}
        data-tip={m.editor_stacks()}
        aria-expanded={panel === 'stacks'}
        aria-controls={panel === 'stacks' ? uid : undefined}
        onclick={(e) => show('stacks', e)}
      >
        <Group size={17} />
      </button>
    {/if}
    {#if checked.size > 1}
      <button
        class="tool insert"
        aria-label={m.editor_insert_group()}
        data-tip={m.editor_insert_group()}
        aria-expanded={panel === 'insert'}
        aria-controls={panel === 'insert' ? uid : undefined}
        onclick={(e) => show('insert', e)}
      >
        <ListPlus size={17} /><span>{m.editor_insert_group()}</span>
      </button>
    {/if}
  {/if}
  {#if panel}
    <div
      class="popover"
      class:keyboard
      style:transform-origin={opener && root?.contains(opener) && root.parentElement
        ? `calc(50% + ${opener.offsetLeft + opener.offsetWidth / 2 - root.parentElement.offsetWidth / 2}px) bottom`
        : 'center bottom'}
      id={uid}
      role="region"
      aria-label={headings[panel]}
      tabindex="-1"
      bind:this={popover}
    >
      <div class="heading">
        <h3>{headings[panel]}</h3>
        <span class="count" aria-live="polite">
          {#if panel !== 'auto' && panel !== 'group' && checked.size}{m.editor_slide_count({
              count: checked.size
            })}{/if}
        </span>
        <button class="icon" aria-label={m.editor_close()} onclick={() => close(true)}>
          <X size={15} />
        </button>
      </div>
      {#if (panel === 'auto' || panel === 'group') && autoScope}
        <AutoLayout {project} scope={autoScope} apply={applyLayout} close={() => close(true)} />
      {:else if panel === 'layout'}
        {#if unitCount >= 2}
          <button class="auto-link" disabled={!canArrange} onclick={(e) => show('auto', e)}>
            <LayoutGrid size={15} />{m.editor_auto_layout()}
          </button>
        {/if}
        {#if unitCount >= 2 && !locked}
          <div class="matrix">
            {#each alignments as [action, label, Icon], i}
              {#if i < 4 || unitCount >= 3}
                <button disabled={!canArrange} onclick={() => arrangeSelection(action)}>
                  <Icon size={16} />{label}
                </button>
              {/if}
            {/each}
          </div>
        {/if}
        <div class="actions">
          {#if locked < selected.length}
            <button
              onclick={() =>
                stackAction('set_pages_locked', { pageIds: selected.map((c) => c.id), locked: true })}
            >
              <Lock size={14} />{m.editor_lock()}
            </button>
          {/if}
          {#if locked}
            <button
              onclick={() =>
                stackAction('set_pages_locked', { pageIds: selected.map((c) => c.id), locked: false })}
            >
              <LockOpen size={14} />{m.editor_unlock()}
            </button>
          {/if}
        </div>
      {:else if panel === 'stacks'}
        {#if canStack}
          <form class="create" onsubmit={createStack}>
            <input
              aria-label={m.editor_stack_name()}
              placeholder={m.editor_stack_name()}
              bind:value={stackName}
              maxlength="140"
              required
            />
            <button class="link" disabled={!stackName.trim()}>{m.editor_create_stack()}</button>
          </form>
        {/if}
        {#each selectedStacks as stack (stack.id)}
          <div class="stack-row">
            <span class="single" title={stack.name}>
              {m.editor_stack_count({
                name: stack.name,
                included: stack.pageIds.filter((id) => inGroup.has(id)).length,
                total: stack.pageIds.length
              })}
            </span>
            <button
              onclick={() =>
                stackAction('set_board_group_collapsed', { groupId: stack.id, collapsed: !stack.collapsed })}
            >
              {stack.collapsed ? m.editor_expand() : m.editor_collapse()}
            </button>
            <button onclick={() => stackAction('remove_board_group', { groupId: stack.id })}>
              {m.editor_unstack()}
            </button>
          </div>
        {/each}
      {:else}
        <form
          onsubmit={(e) => {
            e.preventDefault()
            void insert(targetGroupId, insertAt - 1)
          }}
        >
          <label class="field">
            {m.editor_target_group()}
            <span class="picker">
              <select
                value={targetGroupId}
                onchange={(event) => {
                  targetGroupId = event.currentTarget.value
                  const group = project.slideGroups.find((g) => g.id === targetGroupId)
                  const order = group?.order ?? project.baseOrder ?? project.order
                  insertAt = insertionRange({ ...project, order, activeGroupId: group?.id }).end + 1
                }}
              >
                <option value="">{m.editor_default_group()}</option>
                {#each project.slideGroups as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
              </select>
              <ChevronsUpDown size={14} />
            </span>
          </label>
          <label class="field">
            {m.editor_position()}<input
              type="number"
              min="1"
              max={maxPosition}
              bind:value={insertAt}
              required
            />
          </label>
          <button class="apply" disabled={!checked.size}>{m.editor_insert_selection()}</button>
        </form>
      {/if}
    </div>
  {/if}
</div>

<style>
  .tools,
  .heading,
  .actions,
  .create,
  .stack-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .tools {
    gap: 2px;
  }
  .popover button {
    white-space: normal;
    overflow-wrap: anywhere;
    font-size: 13px;
    min-height: 34px;
    padding: 0 8px;
    gap: 5px;
    border-radius: 9px;
    transition:
      transform 120ms var(--ease),
      background-color 110ms ease,
      color 110ms ease;
  }
  .popover button:active:not(:disabled, :focus-visible) {
    transform: scale(0.97);
  }
  .tools .auto-link {
    width: 100%;
    justify-content: flex-start;
    margin-bottom: 6px;
    color: var(--accent);
  }
  .tools .insert {
    color: var(--accent);

    gap: 4px;
    --tool-padding: 9px;
    font-size: 12px;
    font-weight: 620;
    font-variant-numeric: tabular-nums;
  }
  .tools .link {
    color: var(--accent);
  }
  .popover {
    position: absolute;
    left: 50%;
    translate: -50% 0;
    bottom: calc(100% + 9px);
    width: min(326px, 100cqw - 16px);
    max-height: calc(100cqh - 86px);
    overflow: auto;
    overscroll-behavior: contain;
    padding: 10px;
    border-radius: 18px;
    box-shadow:
      0 8px 30px #14142713,
      0 2px 6px #14142709,
      0 0 0 1px #14142708;
    background: rgba(255, 255, 255, 0.94);
    backdrop-filter: blur(20px) saturate(150%);
    color: #25252c;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    transform-origin: 36px bottom;
    outline: none;
  }
  .popover:not(.keyboard) {
    transition:
      opacity 125ms ease,
      transform 165ms var(--ease);
    @starting-style {
      opacity: 0;
      transform: translateY(4px) scale(0.975);
    }
  }
  .heading {
    min-height: 36px;
    gap: 6px;
    margin: 0 0 5px;
    padding-left: 7px;
  }
  h3 {
    font-size: 14px;
    font-weight: 670;
    letter-spacing: -0.03em;
  }
  .count {
    color: #6a6a75;
    font-size: 12px;
    font-weight: 500;
    margin-right: auto;
    white-space: nowrap;
  }
  .tools .link {
    flex: none;
    padding: 0 6px;
    font-weight: 570;
  }
  .actions {
    margin-top: 8px;
  }
  .actions button,
  .matrix button {
    flex: 1;
    background: #f4f4f7;
  }
  .matrix {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
  }
  .field {
    align-items: center;
    grid-template-columns: auto minmax(0, 1fr);
    padding: 0 6px 0 8px;
    min-height: 42px;
    font-size: 13px;
    font-weight: 540;
  }
  .picker {
    position: relative;
    display: flex;
    align-items: center;
  }
  .picker :global(svg) {
    position: absolute;
    right: 6px;
    pointer-events: none;
    color: var(--muted);
  }
  .picker select {
    appearance: none;
    background: transparent;
    text-align: right;
    text-align-last: right;
    padding: 7px 28px 7px 10px;
    font-size: 13px;
    text-overflow: ellipsis;
    cursor: pointer;
  }

  .tools .apply:disabled {
    color: #63636e;
    background: var(--subtle);
    opacity: 1;
  }
  .tools .apply {
    width: 100%;
    min-height: 36px;
    background: var(--tool-blue);
    color: white;
    font-weight: 610;
    margin-top: 8px;
  }
  .create,
  .stack-row {
    padding: 4px;
  }
  .stack-row {
    padding-left: 8px;
  }
  .stack-row button {
    padding-inline: 6px;
  }
  .create input,
  .field input {
    padding: 8px 10px;
    font-size: 13px;
  }
  .field input {
    text-align: right;
    width: 80px;
    justify-self: end;
  }
  @media (hover: hover) and (pointer: fine) {
    .picker select:enabled:hover,
    .tools .actions button:enabled:hover,
    .matrix button:enabled:hover {
      background: #ededf1;
    }
    .tools .apply:enabled:hover {
      background: var(--tool-hover);
    }
  }
  @container (max-width: 510px) {
    .tools .insert {
      --tool-padding: 0px;
    }
    .insert span {
      display: none;
    }
  }
  @container (max-width: 410px) {
    .popover {
      max-width: 100%;
    }
    .tools {
      gap: 1px;
    }
  }
  @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
    .popover {
      background: white;
      backdrop-filter: none;
    }
  }
  @media (prefers-contrast: more) {
    .popover {
      outline: 1px solid currentColor;
    }
  }
</style>
