<script module lang="ts">
  import type { Component } from 'svelte'
  export type MenuAction = {
    label: string
    icon?: Component<{ size: number }>
    disabled?: boolean
    danger?: boolean
    shortcut?: string
    select: () => void
  }
</script>

<script lang="ts">
  import { tick } from 'svelte'
  import type { MenuAnchor } from './context-trigger'

  let { label, items }: { label: string; items: MenuAction[] } = $props()
  let menu: HTMLDivElement
  let trigger: HTMLElement | undefined
  let search = '',
    lastKey = 0
  function buttons() {
    return [...menu.querySelectorAll<HTMLButtonElement>('button:enabled')]
  }
  export async function open(anchor: MenuAnchor) {
    trigger = anchor.trigger
    search = ''
    await tick()
    if (!menu?.isConnected || !trigger?.isConnected || !items.length) return
    menu.showPopover()
    const { offsetWidth: w, offsetHeight: h } = menu
    const left = anchor.x + w + 8 > innerWidth ? anchor.x - w : anchor.x
    const top = anchor.y + h + 8 > innerHeight ? anchor.y - h : anchor.y
    menu.style.left = Math.max(8, Math.min(innerWidth - w - 8, left)) + 'px'
    menu.style.top = Math.max(8, Math.min(innerHeight - h - 8, top)) + 'px'
    menu.style.transformOrigin =
      (left < anchor.x ? 'right' : 'left') + ' ' + (top < anchor.y ? 'bottom' : 'top')
    const focus = anchor.keyboard ? (buttons()[0] ?? menu) : menu
    focus.focus({ preventScroll: true })
  }
  function close(restore = true) {
    if (!menu?.matches(':popover-open')) return
    menu.hidePopover()
    if (restore) trigger?.focus({ preventScroll: true })
  }
  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
    e.stopPropagation()
    const enabled = buttons()
    const i = enabled.indexOf(document.activeElement as HTMLButtonElement)
    let target: HTMLButtonElement | undefined
    switch (e.key) {
      case 'ArrowUp':
        target = enabled[i <= 0 ? enabled.length - 1 : i - 1]
        break
      case 'ArrowDown':
        target = enabled[(i + 1) % enabled.length]
        break
      case 'Home':
        target = enabled[0]
        break
      case 'End':
        target = enabled.at(-1)
        break
      default: {
        if (e.key.length !== 1 || e.key === ' ') return
        const now = performance.now()
        search = (now - lastKey < 600 ? search : '') + e.key.toLowerCase()
        lastKey = now
        target = enabled.find((button) => button.textContent?.trim().toLowerCase().startsWith(search))
      }
    }
    e.preventDefault()
    target?.focus()
  }
  function dismiss(e: Event) {
    if (e.target instanceof Node && trigger && e.target.contains(trigger)) close(false)
  }
</script>

<svelte:window onresize={() => close(false)} onscrollcapture={dismiss} onblur={() => close(false)} />
<div
  bind:this={menu}
  popover="auto"
  tabindex="-1"
  role="menu"
  aria-label={label}
  onkeydown={keys}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each items as item}
    <button
      role="menuitem"
      tabindex="-1"
      disabled={item.disabled}
      class:danger={item.danger}
      onpointermove={(e) => {
        if (e.pointerType === 'mouse' && document.activeElement !== e.currentTarget)
          e.currentTarget.focus({ preventScroll: true })
      }}
      onclick={() => {
        close()
        item.select()
      }}
    >
      {#if item.icon}<item.icon size={15} />{/if}
      <span>{item.label}</span>
      {#if item.shortcut}<kbd>{item.shortcut}</kbd>{/if}
    </button>
  {/each}
</div>

<style>
  [role='menu'] {
    inset: auto;
    position: fixed;
    margin: 0;
    border: 0;
    outline: none;
    padding: 5px;
    min-width: min(172px, calc(100vw - 16px));
    max-width: calc(100vw - 16px);
    max-height: calc(100dvh - 16px);
    overflow: auto;
    border-radius: 13px;
    color: inherit;
    background: white;
    box-shadow:
      0 2px 5px #1414270a,
      0 8px 28px #1414271a,
      0 0 0 1px #1414270c;
  }
  button {
    width: 100%;
    justify-content: flex-start;
    gap: 9px;
    padding-inline: 10px;
    border-radius: 8px;
    font-size: 13px;
    min-height: 34px;
  }
  span {
    overflow-wrap: anywhere;
    white-space: normal;
    text-align: start;
  }
  kbd {
    margin-left: auto;
    font: inherit;
    font-size: 12px;
    opacity: 0.65;
  }
  button:enabled:is(:hover, :focus) {
    outline: none;
    background: var(--subtle);
  }
  .danger {
    color: #b42a31;
  }
  .danger:enabled:is(:hover, :focus) {
    background: #fff1f2;
  }
  @media (prefers-reduced-motion: no-preference) {
    :popover-open {
      animation: appear 115ms cubic-bezier(0.2, 0.75, 0.3, 1);
    }
    @keyframes appear {
      from {
        opacity: 0;
        transform: scale(0.97);
      }
    }
  }
</style>
