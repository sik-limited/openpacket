<script lang="ts">
  import { onMount } from 'svelte'
  import {
    AlignStartVertical,
    AlignCenterVertical,
    AlignEndVertical,
    AlignStartHorizontal,
    AlignCenterHorizontal,
    AlignEndHorizontal,
    AlignHorizontalSpaceAround,
    AlignVerticalSpaceAround,
    ArrowDown,
    ArrowUp,
    Bold,
    Check,
    Copy,
    CornerLeftUp,
    Highlighter,
    Italic,
    Link,
    Pencil,
    Trash2
  } from '@lucide/svelte'
  import { m } from '#lib/paraglide/messages.js'
  import {
    dropIndicator,
    findDropTarget,
    isHidden,
    isTextBlock,
    labelOf,
    selectableFrom,
    selectorOf,
    textBlockFrom,
    type DropTarget
  } from './canvas'
  import {
    applyCanvasOperation,
    moveOperation,
    type CanvasSession,
    type CanvasOperation
  } from './canvas-operations'
  import {
    gridSwap,
    isPositioned,
    positionDrag,
    alignSelection,
    union,
    type Guides,
    type Corner,
    type Alignment
  } from './canvas-position'
  import { reserved, background, marqueeTargets, toggleMember } from './canvas-selection'
  import CanvasDock from './CanvasDock.svelte'
  import { outsidePress } from './canvas-outside'

  let { doc, session, scale }: { doc: Document; session: CanvasSession; scale: number } = $props()
  const subscribeOutside = outsidePress()
  let selection = $state.raw<Element[]>([])
  const selected = $derived(selection[0] ?? null)
  const multiple = $derived(selection.length > 1)
  const selectionLabel = $derived(
    multiple ? m.editor_elements_selected({ count: selection.length }) : selected ? labelOf(selected) : ''
  )
  let area = $state.raw<DOMRect>()
  let hits = $state.raw<{ el: Element; rect: DOMRect }[]>([])
  let marquee: ReturnType<typeof marqueeTargets> | undefined
  let memberRects = $state.raw<DOMRect[]>([])
  const corners: Corner[] = ['nw', 'ne', 'sw', 'se']
  function choose(el: Element | null, add = false) {
    if (!el) selection = []
    else selection = add ? toggleMember(selection, el) : [el]
  }
  function align(mode: Alignment) {
    apply(...alignSelection(selection, mode))
    doc.defaultView?.focus()
  }
  let hovered = $state.raw<Element | null>(null)
  let editing = $state.raw<Element | null>(null)
  let dragging = $state(false)
  let press:
    | { handle?: HTMLButtonElement; add: boolean; el: Element | null; pointer: number; x: number; y: number }
    | undefined
  let dropRect = $state.raw<ReturnType<typeof dropIndicator> | null>(null)
  let selectedRect = $state.raw<DOMRect>()
  let hoveredRect = $state.raw<DOMRect>()
  let toolbarWidth = $state(0)
  let frame = 0
  let dragFrame = 0
  let lastMove: PointerEvent
  let placement: ReturnType<typeof positionDrag> | undefined
  let guides = $state.raw<Guides>({})
  let panel = $state<'layers' | 'style' | null>(null)
  let revision = $state(0)

  // Presentation slots belong to a template or group, not the slide's text editor.
  const selectable = (el: Element | null) => (el && !el.closest(reserved) ? el : null)
  const mutable = (el: Element) => !el.closest(reserved) && !el.querySelector(reserved)
  const canEdit = (el: Element) => isTextBlock(el) && mutable(el)
  const canChangeStructure = $derived(!multiple && !!selected && mutable(selected))

  // Karma's overlay lives outside the iframe. Read geometry only after an interaction
  // or resize, and scale coordinates without shrinking the toolbar or its hit targets.
  function refresh() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (dragging) return
      memberRects = selection.map((el) => el.getBoundingClientRect())
      selectedRect = memberRects.length ? union(memberRects) : undefined
      hoveredRect =
        hovered && !selection.includes(hovered) && !dragging && !editing
          ? hovered.getBoundingClientRect()
          : undefined
    })
  }
  $effect(() => {
    const observer = new ResizeObserver(refresh)
    for (const el of selection) observer.observe(el)
    if (hovered) observer.observe(hovered)
    refresh()
    return () => observer.disconnect()
  })
  type Rect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
  const box = (r: Rect) =>
    `left:${r.left * scale}px;top:${r.top * scale}px;width:${r.width * scale}px;height:${r.height * scale}px`
  const toolbarStyle = $derived.by(() => {
    const r = selectedRect
    if (!r) return ''
    const top =
      r.top * scale > 42
        ? r.top * scale - 40
        : Math.min(r.bottom * scale + 6, doc.documentElement.clientHeight * scale - 40)
    const left = Math.min(r.left * scale, doc.documentElement.clientWidth * scale - toolbarWidth - 4)
    return `top:${Math.max(4, top)}px;left:${Math.max(4, left)}px`
  })

  let editorSelector = ''
  let lastHtml = ''
  function startEditing(el: Element, x?: number, y?: number) {
    if (editing || !canEdit(el)) return
    panel = null
    editing = el
    choose(el)
    editorSelector = selectorOf(el, doc.body)
    lastHtml = el.innerHTML
    el.setAttribute('contenteditable', 'true')
    el.setAttribute('spellcheck', 'false')
    ;(el as HTMLElement).focus({ preventScroll: true })
    const range = x != null && y != null ? doc.caretRangeFromPoint?.(x, y) : null
    const selection = doc.getSelection()
    if (range && selection && el.contains(range.startContainer)) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
    refresh()
  }
  function commitText() {
    if (!editing) return
    // Chrome leaves a solitary line break after clearing an editable field.
    const content = editing.innerHTML
    const html = content === '<br>' ? '' : content
    if (html === lastHtml) return
    if (session.commit({ op: 'set_html', selector: editorSelector, html })) lastHtml = html
    else editing.innerHTML = lastHtml
    refresh()
  }
  function stopEditing() {
    if (!editing) return
    commitText()
    if (!lastHtml) editing.replaceChildren()
    editing.removeAttribute('contenteditable')
    editing.removeAttribute('spellcheck')
    editing = null
    doc.getSelection()?.removeAllRanges()
    doc.defaultView?.focus()
    refresh()
  }
  function format(command: 'bold' | 'italic' | 'link' | 'mark') {
    if (!editing || !editing.contains(doc.getSelection()?.anchorNode ?? null)) return
    if (command === 'link') {
      const url = window.prompt(m.editor_link(), 'https://')?.trim()
      if (url && /^(https?:\/\/|mailto:|tel:|#|\/)/i.test(url)) doc.execCommand('createLink', false, url)
    } else if (command === 'mark') {
      const text = doc.getSelection()?.toString() ?? ''
      if (text)
        doc.execCommand(
          'insertHTML',
          false,
          `<mark>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</mark>`
        )
    } else doc.execCommand(command)
    commitText()
  }

  function selectParent() {
    const parent = selected?.parentElement
    choose(parent && parent !== doc.body ? parent : null)
  }
  function sibling(el: Element, direction: 'previous' | 'next') {
    const key = direction === 'previous' ? 'previousElementSibling' : 'nextElementSibling'
    let ref = el[key]
    while (ref && isHidden(ref)) ref = ref[key]
    return ref
  }
  function structural(op: 'duplicate' | 'remove') {
    if (!selected || !canChangeStructure) return
    const operation = { op, selector: selectorOf(selected, doc.body) }
    if (!session.commit(operation)) return
    const next = sibling(selected, 'next') ?? sibling(selected, 'previous') ?? selected.parentElement
    const copy = applyCanvasOperation(doc, operation)
    choose(copy ?? selectable(next !== doc.body ? next : null))
    hovered = null
    revision++
    refresh()
  }
  function apply(...operations: CanvasOperation[]) {
    if (!operations.length || !session.commit(...operations)) return
    for (const operation of operations) applyCanvasOperation(doc, operation)
    revision++
    refresh()
  }
  function changeStyle(property: string, value: string | null) {
    if (!selected) return
    apply(
      ...selection.map((el): CanvasOperation => ({
        op: 'set_style',
        selector: selectorOf(el, doc.body),
        style: {
          [property]: value === null ? null : value + ' !important'
        }
      }))
    )
  }
  function move(el: Element, target: DropTarget) {
    const operation = moveOperation(el, target)
    const changes = target.where === 'inside' ? [] : gridSwap(el, target.ref)
    if (operation) changes.push(operation)
    apply(...changes)
  }
  function moveSelected(direction: 'previous' | 'next') {
    if (!selected) return
    const ref = sibling(selected, direction)
    if (ref && selectable(ref)) move(selected, { ref, where: direction === 'previous' ? 'before' : 'after' })
  }

  function targetAt(event: PointerEvent, el: Element) {
    const { clientX: x, clientY: y } = event
    if (x < 0 || y < 0 || x >= doc.documentElement.clientWidth || y >= doc.documentElement.clientHeight)
      return
    const target = findDropTarget(doc, x, y, el)
    if (!target || el.contains(target.ref) || target.ref.closest(reserved)) return
    return target
  }
  function dragArgs(event: PointerEvent) {
    const ratio = press!.handle ? scale : 1
    return [
      { x: (event.clientX - press!.x) / ratio, y: (event.clientY - press!.y) / ratio },
      event.altKey ? 0 : 4 / Math.max(scale, 0.1),
      event.shiftKey
    ] as const
  }
  function cancelDrag() {
    if (placement) {
      const initial = placement.cancel()
      selectedRect = initial.rect
      memberRects = initial.rects
    }
    placement = undefined
    guides = {}
    marquee = undefined
    area = undefined
    hits = []
    const active = press
    press = undefined
    dragging = false
    dropRect = null
    cancelAnimationFrame(dragFrame)
    dragFrame = 0
    if (active) {
      const owner = active.handle ?? doc.documentElement
      if (owner.hasPointerCapture(active.pointer)) owner.releasePointerCapture(active.pointer)
      refresh()
    }
  }
  function resize(event: PointerEvent, corner: Corner) {
    if (!event.isPrimary || event.button !== 0 || press) return
    event.preventDefault()
    const handle = event.currentTarget as HTMLButtonElement
    handle.setPointerCapture(event.pointerId)
    press = { handle, el: null, pointer: event.pointerId, x: event.clientX, y: event.clientY, add: false }
    dragging = true
    hovered = null
    placement = positionDrag(selection, false, corner)
    placement.preview({ x: 0, y: 0 }, 0, false)
  }
  function resizeKey(event: KeyboardEvent, corner: Corner) {
    event.stopPropagation()
    if (!event.key.startsWith('Arrow') || press) return onKey(event)
    event.preventDefault()
    const amount = event.shiftKey ? 10 : 1
    const resize = positionDrag(selection, false, corner)
    const changes = resize.operations({
      x: event.key === 'ArrowRight' ? amount : event.key === 'ArrowLeft' ? -amount : 0,
      y: event.key === 'ArrowDown' ? amount : event.key === 'ArrowUp' ? -amount : 0
    })
    resize.cancel()
    apply(...changes)
  }
  function pointerDown(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || editing?.contains(event.target as Node)) return
    stopEditing()
    event.preventDefault()
    doc.defaultView?.focus()
    const el = selectable(selectableFrom(event.target, doc.body, event.altKey))
    const add = event.shiftKey || event.ctrlKey || event.metaKey
    press = { el, pointer: event.pointerId, x: event.clientX, y: event.clientY, add }
  }
  function marqueeArea(event: PointerEvent) {
    const { x, y } = press!
    return new DOMRect(
      Math.min(x, event.clientX),
      Math.min(y, event.clientY),
      Math.abs(event.clientX - x),
      Math.abs(event.clientY - y)
    )
  }
  function pointerMove(event: PointerEvent) {
    if (editing || !event.isPrimary || (press && press.pointer !== event.pointerId)) return
    if (press && !dragging && Math.hypot(event.clientX - press.x, event.clientY - press.y) * scale > 5) {
      dragging = true
      hovered = null
      const { el, add } = press
      const member = el && selection.find((item) => item.contains(el))
      const r = selectedRect
      const gap =
        multiple &&
        !add &&
        r &&
        press.x >= r.left &&
        press.x <= r.right &&
        press.y >= r.top &&
        press.y <= r.bottom &&
        (!el || selection.some((item) => el.contains(item)))
      if (multiple && (member || gap)) placement = positionDrag(selection, true)
      else if (!el || (!member && (add || background(el, doc.body)))) {
        marquee = marqueeTargets(doc.body, add ? selection : [])
      } else {
        choose(el)
        if (isPositioned(el)) placement = positionDrag([el], true)
      }
      doc.documentElement.setPointerCapture(event.pointerId)
    }
    if (!dragging) {
      hovered = selectable(selectableFrom(event.target, doc.body, event.altKey))
      return
    }
    lastMove = event
    if (!dragFrame)
      dragFrame = requestAnimationFrame(() => {
        dragFrame = 0
        if (marquee) {
          area = marqueeArea(lastMove)
          hits = marquee(area)
          return
        }
        if (placement) {
          const preview = placement.preview(...dragArgs(lastMove))
          guides = preview.guides
          selectedRect = preview.rect
          memberRects = preview.rects
          return
        }
        const target = press?.el && targetAt(lastMove, press.el)
        dropRect = target ? dropIndicator(target) : null
      })
  }
  function pointerUp(event: PointerEvent) {
    if (press?.pointer !== event.pointerId) return
    if (placement) {
      const operations = placement.operations(...dragArgs(event))
      cancelDrag()
      apply(...operations)
      doc.defaultView?.focus()
      return
    }
    if (marquee) selection = marquee(marqueeArea(event)).map((item) => item.el)
    else if (dragging && press.el) {
      const target = targetAt(event, press.el)
      if (target) move(press.el, target)
    } else {
      const hit = press.el
      // A modifier-click on a child toggles the selected container as a whole.
      const member = press.add && hit && selection.find((item) => item.contains(hit))
      choose(member || hit, press.add)
    }
    cancelDrag()
  }

  function onKey(event: KeyboardEvent) {
    if (event.isComposing) return
    const meta = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    if (press && key === 'escape') cancelDrag()
    else if (dragging) return
    else if (meta && key === 's') session.save()
    else if (key === 'escape') {
      if (panel || editing || selected) {
        panel = null
        stopEditing()
        choose(null)
      } else session.exit()
    } else if (editing) return
    else if (meta && (key === 'z' || key === 'y'))
      session.step(event.shiftKey || key === 'y' ? 'redo' : 'undo')
    else if (!selected) {
      if (meta || event.altKey || event.shiftKey) return
      if (key === 'arrowleft') session.previous?.()
      else if (key === 'arrowright') session.next?.()
      else return
    } else if (!meta && !event.altKey && key.startsWith('arrow') && (multiple || isPositioned(selected))) {
      const amount = event.shiftKey ? 10 : 1
      apply(
        ...positionDrag(selection, false).operations({
          x: key === 'arrowleft' ? -amount : key === 'arrowright' ? amount : 0,
          y: key === 'arrowup' ? -amount : key === 'arrowdown' ? amount : 0
        })
      )
    } else if (multiple) return
    else if (meta && key === 'd') structural('duplicate')
    else if (key === 'delete' || key === 'backspace') structural('remove')
    else if (event.altKey && key === 'arrowup') moveSelected('previous')
    else if (event.altKey && key === 'arrowdown') moveSelected('next')
    else if (key === 'enter') startEditing(selected)
    else return
    event.preventDefault()
  }

  // A press on the board around the slide deselects, like one on the slide's own background.
  // Text editing keeps its caret, so a near miss while typing loses nothing.
  function pressedOutside() {
    if (editing || press) return
    hovered = null
    choose(null)
  }

  onMount(() => {
    const controller = new AbortController()
    const events = { signal: controller.signal }
    const releaseOutside = subscribeOutside?.(pressedOutside)
    doc.addEventListener('click', (event) => event.preventDefault(), events)
    doc.addEventListener('pointerdown', pointerDown, events)
    doc.addEventListener('pointermove', pointerMove, events)
    doc.addEventListener('pointerup', pointerUp, events)
    doc.addEventListener('pointercancel', cancelDrag, events)
    doc.documentElement.addEventListener('lostpointercapture', cancelDrag, events)
    doc.addEventListener(
      'pointerleave',
      () => {
        hovered = null
        if (!dragging) cancelDrag()
      },
      events
    )
    doc.defaultView?.addEventListener('blur', cancelDrag, events)
    doc.addEventListener('scroll', refresh, { ...events, capture: true })
    doc.addEventListener(
      'dblclick',
      (event) => {
        if (event.shiftKey || event.ctrlKey || event.metaKey || multiple) return
        const target = selectable(selectableFrom(event.target, doc.body))
        // A standalone span can live next to non-text siblings in a flex row.
        const block =
          target && (textBlockFrom(target, doc.body) ?? selectableFrom(event.target, doc.body, true))
        if (block) startEditing(block, event.clientX, event.clientY)
      },
      events
    )
    doc.addEventListener('keydown', onKey, events)
    window.addEventListener(
      'keydown',
      (event) => {
        if (press?.handle && event.key === 'Escape') onKey(event)
      },
      { ...events, capture: true }
    )
    doc.addEventListener(
      'input',
      (event) => {
        if (!(event as InputEvent).isComposing) commitText()
      },
      events
    )
    doc.addEventListener('compositionend', commitText, events)
    // Every Enter breaks the line inside the same element. Handled here rather than on keydown
    // because the Enter that ends an IME composition is still reported as composing there.
    doc.addEventListener(
      'beforeinput',
      (event) => {
        if (!editing || event.inputType !== 'insertParagraph') return
        event.preventDefault()
        doc.execCommand('insertLineBreak')
      },
      events
    )
    doc.addEventListener(
      'paste',
      (event) => {
        if (!editing) return
        event.preventDefault()
        const text = event.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n')
        if (!text) return
        // Chrome's insertText wraps each further line in a <div>, which a <p> cannot contain.
        if (!text.includes('\n')) doc.execCommand('insertText', false, text)
        else
          doc.execCommand(
            'insertHTML',
            false,
            text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')
          )
      },
      events
    )
    doc.addEventListener('dragstart', (event) => event.preventDefault(), events)
    doc.addEventListener('drop', (event) => event.preventDefault(), events)
    return () => {
      controller.abort()
      releaseOutside?.()
      cancelDrag()
      cancelAnimationFrame(frame)
    }
  })
</script>

{#snippet action(Icon: typeof Bold, label: string, run: () => void, disabled = false)}
  <button
    type="button"
    title={label}
    aria-label={label}
    {disabled}
    onmousedown={(event) => event.preventDefault()}
    onkeydown={(event) => {
      event.stopPropagation()
      if (event.key !== 'Enter' && event.key !== ' ') onKey(event)
    }}
    onclick={run}
  >
    <Icon size={15} />
  </button>
{/snippet}

<div class="outlines">
  {#if guides.x !== undefined}<div class="guide vertical" style:left={guides.x * scale + 'px'}></div>{/if}
  {#if guides.y !== undefined}<div class="guide horizontal" style:top={guides.y * scale + 'px'}></div>{/if}
  {#if hoveredRect && !dragging && !editing}
    <div class="hover" style={box(hoveredRect)}></div>
  {/if}
  {#if area}
    <div class="marquee" style={box(area)}></div>
    {#each hits as hit (hit.el)}<div class="member" style={box(hit.rect)}></div>{/each}
  {:else if selected && selectedRect}
    {#if multiple}
      {#each memberRects as rect}<div class="member" style={box(rect)}></div>{/each}
    {/if}
    <div class="selection" class:editing style={box(selectedRect)}>
      {#if multiple && !panel}
        {#each corners as corner}
          <button
            type="button"
            class={'resize ' + corner}
            aria-label={m.editor_resize_selection()}
            title={m.editor_resize_selection()}
            onpointerdown={(event) => resize(event, corner)}
            onpointermove={(event) => {
              if (press?.handle) pointerMove(event)
            }}
            onpointerup={pointerUp}
            onpointercancel={cancelDrag}
            onlostpointercapture={() => {
              if (press?.handle) cancelDrag()
            }}
            onkeydown={(event) => resizeKey(event, corner)}
          ></button>
        {/each}
      {/if}
    </div>
    {#if !dragging && !panel}
      <div
        class="tools"
        role="group"
        aria-label={selectionLabel}
        style={toolbarStyle}
        bind:clientWidth={toolbarWidth}
      >
        {#if editing}
          {@render action(Bold, m.editor_bold(), () => format('bold'))}
          {@render action(Italic, m.editor_italic(), () => format('italic'))}
          {@render action(Link, m.editor_link(), () => format('link'))}
          {@render action(Highlighter, m.editor_highlight(), () => format('mark'))}
          <i></i>
          {@render action(Check, m.editor_finish_text(), stopEditing)}
        {:else if multiple}
          <span>{selectionLabel}</span>
          {@render action(AlignStartVertical, m.editor_align_left(), () => align('left'))}
          {@render action(AlignCenterVertical, m.editor_align_center(), () => align('center'))}
          {@render action(AlignEndVertical, m.editor_align_right(), () => align('right'))}
          <i></i>
          {@render action(AlignStartHorizontal, m.editor_align_top(), () => align('top'))}
          {@render action(AlignCenterHorizontal, m.editor_align_middle(), () => align('middle'))}
          {@render action(AlignEndHorizontal, m.editor_align_bottom(), () => align('bottom'))}
          {#if selection.length >= 3}
            <i></i>
            {@render action(AlignHorizontalSpaceAround, m.editor_space_horizontal(), () =>
              align('horizontal')
            )}
            {@render action(AlignVerticalSpaceAround, m.editor_space_vertical(), () => align('vertical'))}
          {/if}
        {:else}
          <span>{labelOf(selected)}</span>
          {@render action(CornerLeftUp, m.editor_parent_element(), selectParent)}
          {#if canEdit(selected)}
            {@render action(Pencil, m.editor_edit_element_text(), () => selected && startEditing(selected))}
          {/if}
          <i></i>
          {@render action(ArrowUp, m.editor_move_element_up(), () => moveSelected('previous'))}
          {@render action(ArrowDown, m.editor_move_element_down(), () => moveSelected('next'))}
          {@render action(
            Copy,
            m.editor_duplicate_element(),
            () => structural('duplicate'),
            !canChangeStructure
          )}
          {@render action(Trash2, m.editor_delete(), () => structural('remove'), !canChangeStructure)}
        {/if}
      </div>
    {/if}
  {/if}
  {#if dropRect}
    <div class="drop" class:line={dropRect.line} style={box(dropRect)}></div>
  {/if}
</div>
<div hidden={dragging}>
  <CanvasDock
    {doc}
    {session}
    {selection}
    {selectionLabel}
    {revision}
    bind:panel
    allowed={(el) => !!selectable(el)}
    select={choose}
    hover={(el) => (hovered = el)}
    change={changeStyle}
    beforeOpen={stopEditing}
  />
</div>

<style>
  .outlines {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .guide {
    position: absolute;
    background: #dc2680;
  }
  .vertical {
    top: 0;
    bottom: 0;
    width: 1px;
  }
  .horizontal {
    left: 0;
    right: 0;
    height: 1px;
  }
  .marquee,
  .member {
    position: absolute;
    outline: 1px solid #0ea5e9;
  }
  .marquee {
    background: #0ea5e919;
  }
  .selection .resize {
    position: absolute;
    pointer-events: auto;
    touch-action: none;
    width: 12px;
    height: 12px;
    min-height: 0;
    padding: 0;
    display: block;
    background: white;
    border: 2px solid #0284c7;
    border-radius: 3px;
  }
  .nw,
  .ne {
    top: -6px;
  }
  .sw,
  .se {
    bottom: -6px;
  }
  .nw,
  .sw {
    left: -6px;
  }
  .ne,
  .se {
    right: -6px;
  }
  .nw,
  .se {
    cursor: nwse-resize;
  }
  .ne,
  .sw {
    cursor: nesw-resize;
  }
  .hover,
  .selection,
  .drop {
    position: absolute;
    pointer-events: none;
    outline: 1px solid #38bdf8ba;
    border-radius: 2px;
  }
  .selection,
  .drop {
    outline: 2px solid #0ea5e9;
  }
  .selection.editing {
    outline-color: #10b981;
  }
  .drop {
    background: #0ea5e922;
  }
  .drop.line {
    background: #0ea5e9;
    outline: none;
  }
  .tools {
    position: absolute;
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 4px;
    max-width: calc(100% - 8px);
    overflow-x: auto;
    background: #18181bf5;
    color: #f4f4f5;
    border-radius: 8px;
    box-shadow: 0 3px 12px #0003;
  }
  .tools button {
    flex: none;
    min-height: 28px;
    width: 28px;
    padding: 0;
    border-radius: 6px;
  }
  .tools button:not(:disabled):hover {
    background: #ffffff26;
  }
  .tools button:focus-visible {
    outline: 1px solid white;
    outline-offset: -1px;
  }
  .tools span {
    max-width: 112px;
    padding: 0 6px;
    font: 11px monospace;
    color: #d4d4d8;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  i {
    flex: none;
    height: 16px;
    width: 1px;
    margin-inline: 3px;
    background: #fff3;
  }
</style>
