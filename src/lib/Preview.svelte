<script module lang="ts">
  export type InlineEditing = {
    editText: (id: string, text: string) => void
    save: () => void
    edits?: Record<string, string>
    savedTextVersion?: number
    saving: boolean
  }
</script>

<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { frame } from './render'
  import { prepareMedia } from './render-runtime'
  import type { Source } from './types'
  import { untrack } from 'svelte'
  let {
    slide,
    size,
    inline,
    revealWhenReady = false,
    onRender,
    onFilesDragOver,
    onFilesDrop
  }: {
    slide: Source & { version: number }
    size: { width: number; height: number }
    inline?: InlineEditing
    revealWhenReady?: boolean
    onRender?: (ready: boolean) => void
    onFilesDragOver?: (event: DragEvent) => void
    onFilesDrop?: (event: DragEvent) => void
  } = $props()
  const editable = $derived(!!inline && !slide.js.trim() && !/<script\b/i.test(slide.html))
  let documentSource = $state(untrack(() => frame(slide, false, !editable)))
  let frameElement: HTMLIFrameElement | undefined = $state()
  let ready = $state(false)
  let renderFailed = $state(false)
  const concealed = $derived(revealWhenReady && !ready)
  function reportRender(ok: boolean) {
    ready = ok
    renderFailed = !ok
    onRender?.(ok)
  }
  $effect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frameElement?.contentWindow || event.data?.type !== 'openpacket-render') return
      reportRender(!!event.data.result?.ok)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  })
  $effect(() => {
    // The browser already applied our own text edits. Reloading would reset the caret and IME.
    if (editable && inline?.savedTextVersion === slide.version) return
    const next = frame(slide, false, !editable)
    if (next === untrack(() => documentSource)) return
    ready = false
    renderFailed = false
    documentSource = next
  })

  function enableEditing(event: Event) {
    const doc = (event.currentTarget as HTMLIFrameElement).contentDocument
    if (!doc || doc.URL !== 'about:srcdoc' || !inline) return
    if (onFilesDragOver) {
      doc.addEventListener('dragenter', onFilesDragOver)
      doc.addEventListener('dragover', onFilesDragOver)
    }
    if (onFilesDrop) doc.addEventListener('drop', onFilesDrop)
    const style = doc.createElement('style')
    style.textContent = `
      *, *::before, *::after { animation-play-state: paused !important; transition: none !important; }
      [contenteditable] { cursor: text; min-inline-size: 1ch; min-block-size: 1em; }
      [contenteditable]:hover { outline: 1px dashed #397ccc99; outline-offset: 3px; }
      [contenteditable]:focus { outline: 2px solid #397ccc; outline-offset: 3px; }
    `
    doc.head.append(style)
    const view = doc.defaultView
    if (view)
      void prepareMedia(doc, view, false).then((result) => {
        if (frameElement?.contentDocument === doc) reportRender(result.ok)
      })
    for (const element of doc.querySelectorAll<HTMLElement>('h1[id],h2[id],h3[id],p[id],span[id],li[id]')) {
      const key = element.id
      if (
        element.childElementCount ||
        element.closest('[data-common-key],[data-template],[data-element-id],a') ||
        !/^[a-z][a-z0-9_-]*$/i.test(key) ||
        doc.querySelectorAll('#' + key).length !== 1
      )
        continue
      element.contentEditable = 'plaintext-only'
      if (inline.edits && Object.hasOwn(inline.edits, key)) element.textContent = inline.edits[key]
      const change = () => inline?.editText(key, element.textContent ? element.innerText : '')
      element.oninput = (e) => {
        if (!(e as InputEvent).isComposing) change()
      }
      element.addEventListener('compositionend', change)
      element.onkeydown = (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          inline?.save()
        }
      }
    }
    doc.addEventListener('click', (event) => event.preventDefault())
  }
  let w = $state(0),
    h = $state(0)
  const scale = $derived(Math.max(0, Math.min(w / size.width, h / size.height)))
</script>

<div class="stage" bind:clientWidth={w} bind:clientHeight={h}>
  <div class="page" inert={concealed} style:width={size.width * scale + 'px'} style:height={size.height * scale + 'px'}>
    {#if editable}
      <!-- Static text editing has DOM access but never script permission. -->
      <iframe
        bind:this={frameElement}
        class="editable"
        width={size.width}
        height={size.height}
        sandbox="allow-same-origin"
        title={m.editor_preview()}
        srcdoc={documentSource}
        onload={enableEditing}
        style:transform={'scale(' + scale + ')'}
      ></iframe>
    {:else}
      <iframe
        bind:this={frameElement}
        width={size.width}
        height={size.height}
        sandbox="allow-scripts"
        title={m.editor_preview()}
        srcdoc={documentSource}
        style:transform={'scale(' + scale + ')'}
      ></iframe>
    {/if}
  </div>
  {#if renderFailed}<div class="render-error" role="status">{m.app_preview_render_failed()}</div>{/if}
</div>

<style>
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    display: grid;
    place-items: center;
  }
  .page {
    background: white;
    box-shadow:
      0 2px 14px #0f172a0a,
      0 0 0 1px #0f172a07;
    overflow: hidden;
  }
  .page[inert] {
    opacity: 0;
  }
  .render-error {
    position: absolute;
    inset-inline: 1rem;
    inset-block-end: 1rem;
    padding: 0.5rem 0.75rem;
    background: #fff7e6;
    color: #703b00;
    border-radius: 0.375rem;
    font-size: 0.875rem;
  }
  .editable {
    pointer-events: auto;
  }
  iframe {
    display: block;
    transform-origin: 0 0;
    border: 0;
  }
</style>
