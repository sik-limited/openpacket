<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { onMount, type Snippet } from 'svelte'
  import { X } from '@lucide/svelte'
  let {
    title,
    close,
    children,
    width = 450
  }: { title: string; close: () => void; children: Snippet; width?: number } = $props()
  let dialog: HTMLDialogElement
  onMount(() => {
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => dialog?.close()
  })
</script>

<dialog
  bind:this={dialog}
  aria-label={title}
  style:max-width={width + 'px'}
  oncancel={(e) => {
    e.preventDefault()
    close()
  }}
>
  <div class="row head">
    <h2>{title}</h2>
    <div class="spacer"></div>
    <button class="icon" aria-label={m.editor_close()} onclick={close}><X size={19} /></button>
  </div>
  {@render children()}
</dialog>

<style>
  dialog {
    border: 0;
    color: inherit;
    border-radius: 20px;
    padding: 24px 26px 26px;
    box-shadow: 0 18px 80px #14152229;
    width: calc(100% - 28px);
    max-height: 90dvh;
    overscroll-behavior: contain;
  }
  dialog::backdrop {
    background: #18192840;
  }
  .head {
    margin-bottom: 18px;
  }
  .head button {
    margin-right: -8px;
  }
</style>
