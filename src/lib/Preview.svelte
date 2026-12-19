<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { frame } from './render'
  import { prepareMedia } from './render-runtime'
  import type { Source } from './types'
  import { untrack, onDestroy } from 'svelte'
  import { scriptFree, type EditorMedia } from './domains/library/preview-assets'
  import { applyCanvasOperation, type CanvasSession } from './karma/canvas-operations'
  let {
    slide,
    size,
    inline,
    revealWhenReady = false,
    onRender,
    onFilesDragOver,
    onFilesDrop
  }: {
    slide: Source & EditorMedia & { version: number }
    size: { width: number; height: number }
    inline?: CanvasSession
    revealWhenReady?: boolean
    onRender?: (ready: boolean) => void
    onFilesDragOver?: (event: DragEvent) => void
    onFilesDrop?: (event: DragEvent) => void
  } = $props()
  const hintId = $props.id()
  // A new draft object arrives on each input. Keep full-source scans off that path.
  const hasSession = $derived(!!inline)
  const savedVersion = $derived(inline?.savedVersion)
  const editable = $derived(hasSession && scriptFree(slide))
  // Download editor controls alongside the focused iframe, never for board thumbnails.
  const editorModule = $derived(editable ? import('./karma/CanvasEditor.svelte').catch(() => null) : null)
  let CanvasEditor = $state.raw<typeof import('./karma/CanvasEditor.svelte').default>()
  const mediaUrls: string[] = []
  function releaseMedia() {
    for (const url of mediaUrls) URL.revokeObjectURL(url)
    mediaUrls.length = 0
  }
  onDestroy(releaseMedia)
  function render(source: Source & EditorMedia, editing: boolean) {
    releaseMedia()
    const local =
      editing && source.withMedia
        ? source.withMedia((file) => {
            const url = URL.createObjectURL(file)
            mediaUrls.push(url)
            return url
          })
        : source
    return frame(local, false, !editing)
  }
  // The initial srcdoc is needed synchronously. Reuse it on the first effect
  // instead of rebuilding multi-megabyte media strings twice.
  let rendered = untrack(() => ({ slide, editable }))
  let documentSource = $state(render(rendered.slide, rendered.editable))
  let frameElement: HTMLIFrameElement | undefined = $state()
  let ready = $state(false)
  let renderFailed = $state(false)
  let canvas = $state.raw<Document>()
  const concealed = $derived(revealWhenReady && !ready)
  function reportRender(ok: boolean) {
    ready = ok
    renderFailed = !ok
    onRender?.(ok)
  }
  $effect(() => {
    if (editable) return
    const receive = (event: MessageEvent) => {
      if (event.source !== frameElement?.contentWindow || event.data?.type !== 'openpacket-render') return
      reportRender(!!event.data.result?.ok)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  })
  $effect(() => {
    // Keep the locally applied text and positions without resetting selection or the caret.
    if (editable && savedVersion === slide.version) return
    if (slide === rendered.slide && editable === rendered.editable) return
    rendered = { slide, editable }
    const next = render(slide, editable)
    if (next === untrack(() => documentSource)) return
    ready = false
    renderFailed = false
    canvas = undefined
    documentSource = next
  })
  function enableEditing(event: Event) {
    const doc = (event.currentTarget as HTMLIFrameElement).contentDocument
    if (!doc || doc.URL !== 'about:srcdoc' || !inline) return
    canvas = doc
    for (const operation of inline.operations ?? []) applyCanvasOperation(doc, operation)
    if (onFilesDragOver) {
      doc.addEventListener('dragenter', onFilesDragOver)
      doc.addEventListener('dragover', onFilesDragOver)
    }
    if (onFilesDrop) doc.addEventListener('drop', onFilesDrop)
    const style = doc.createElement('style')
    style.textContent = `
      *, *::before, *::after { animation-play-state: paused !important; transition: none !important; }
      body { touch-action: none; }
      [contenteditable] { outline: none; cursor: text; min-inline-size: 1ch; min-block-size: 1em; }
      img, video { -webkit-user-drag: none; }
    `
    doc.head.append(style)
    const view = doc.defaultView
    if (view)
      void Promise.all([prepareMedia(doc, view, false, false), editorModule]).then(([result, module]) => {
        if (frameElement?.contentDocument !== doc) return
        CanvasEditor = module?.default
        reportRender(result.ok && !!module)
      })
  }
  let w = $state(0),
    h = $state(0)
  const scale = $derived(Math.max(0, Math.min(w / size.width, h / size.height)))
</script>

<div class="stage" bind:clientWidth={w} bind:clientHeight={h}>
  <div
    class="page"
    inert={concealed}
    style:width={size.width * scale + 'px'}
    style:height={size.height * scale + 'px'}
  >
    {#if editorModule}
      <span id={hintId} hidden>{m.editor_edit_slide_hint()}</span>
      <!-- Static text editing has DOM access but never script permission. -->
      <iframe
        bind:this={frameElement}
        class="editable"
        aria-describedby={hintId}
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
  {#if editable && CanvasEditor && canvas && inline && ready}
    {#key canvas}
      <div class="overlay" style:width={size.width * scale + 'px'} style:height={size.height * scale + 'px'}>
        <CanvasEditor doc={canvas} session={inline} {scale} />
      </div>
    {/key}
  {:else if inline && ready}
    <span class="hint">{m.editor_edit_static_only()}</span>
  {/if}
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
  .overlay {
    position: absolute;
    pointer-events: none;
  }
  .page {
    position: relative;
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
  .hint {
    position: absolute;
    inset-block-start: calc(100% + 10px);
    inset-inline: min(25%, 100px);
    max-height: 48px;
    overflow: auto;
    pointer-events: auto;
    color: #484851;
    font-size: 12px;
    text-align: center;
  }
  iframe {
    display: block;
    transform-origin: 0 0;
    border: 0;
  }
</style>
