<script lang="ts">
  import { Upload } from '@lucide/svelte'
  import { m } from '#lib/paraglide/messages.js'
  import Dialog from './Dialog.svelte'

  let { title, accept, formats, close, onFile }: {
    title: string
    accept: string
    formats: string
    close: () => void
    onFile: (file: File) => Promise<void>
  } = $props()

  const id = $props.id()
  let input: HTMLInputElement | undefined = $state()
  let dragging = $state(false)
  let busy = $state(false)
  let error = $state('')

  async function choose(files: FileList | null | undefined) {
    if (busy || !files?.length) return
    if (files.length > 1) {
      error = m.file_import_single()
      return
    }
    const file = files[0]
    const name = file.name.toLowerCase()
    if (!accept.split(',').some((type) => type.startsWith('.') ? name.endsWith(type) : file.type === type)) {
      error = m.file_import_invalid({ formats })
      return
    }
    error = ''
    busy = true
    try {
      await onFile(file)
      close()
    } catch (cause) {
      error = cause instanceof Error ? cause.message : m.gallery_file_error()
    } finally {
      busy = false
    }
  }

  function dragOver(event: DragEvent) {
    const transfer = event.dataTransfer
    if (!transfer?.types.includes('Files')) return
    event.preventDefault()
    transfer.dropEffect = busy ? 'none' : 'copy'
    dragging = !busy
  }

  function drop(event: DragEvent) {
    event.preventDefault()
    dragging = false
    void choose(event.dataTransfer?.files)
  }

  function preventOutsideFileDrop(event: DragEvent) {
    if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'none'
    dragging = false
  }
</script>

<svelte:window ondragover={preventOutsideFileDrop} ondrop={preventOutsideFileDrop} />

<Dialog {title} {close} closeDisabled={busy}>
  <input
    type="file"
    {accept}
    bind:this={input}
    hidden
    onchange={(event) => {
      void choose(event.currentTarget.files)
      event.currentTarget.value = ''
    }}
  />
  <button
    type="button"
    class="dropzone"
    class:dragging
    data-focus
    aria-labelledby={id + '-choose'}
    aria-describedby={id + '-drop ' + id + '-formats'}
    aria-disabled={busy}
    onclick={() => { if (!busy) input?.click() }}
    ondragover={dragOver}
    ondragleave={() => (dragging = false)}
    ondrop={drop}
  >
    <Upload size={22} aria-hidden="true" />
    <span id={id + '-choose'}>{m.file_import_choose()}</span>
    <span id={id + '-drop'} class="helper">{m.file_import_drop()}</span>
    <span id={id + '-formats'} class="helper formats">{m.file_import_formats({ formats })}</span>
  </button>
  <p class="helper status" role="status">{busy ? m.file_import_busy() : ''}</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</Dialog>

<style>
  .dropzone {
    display: grid;
    justify-items: center;
    gap: 8px;
    inline-size: 100%;
    padding: 22px 16px;
    white-space: normal;
    text-align: center;
    border: 1px dashed #8b8c94;
    border-radius: 13px;
  }
  .dropzone > :global(*) {
    pointer-events: none;
  }
  .dropzone.dragging {
    border-color: var(--accent);
    background: var(--subtle);
  }
  .dropzone[aria-disabled='true'] {
    cursor: default;
  }
  .formats {
    font-size: 12px;
  }
  .status:not(:empty),
  .error {
    margin-block-start: 12px;
  }
  .error {
    color: #ab3026;
    font-size: 14px;
    overflow-wrap: anywhere;
  }
</style>
