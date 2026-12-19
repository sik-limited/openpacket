<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { frame } from './render'
  import { prepareMedia } from './render-runtime'
  import type { Source } from './types'

  let { slide, size, onRender }: {
    slide: Source
    size: { width: number; height: number }
    onRender: (element: HTMLIFrameElement, ready: boolean) => void
  } = $props()

  async function loaded(event: Event) {
    const element = event.currentTarget as HTMLIFrameElement
    const document = element.contentDocument
    const view = element.contentWindow
    if (!document || !view || document.URL !== 'about:srcdoc') {
      onRender(element, false)
      return
    }
    const result = await prepareMedia(document, view, false)
    if (element.isConnected && element.contentDocument === document) onRender(element, result.ok)
  }
</script>

<!-- Canvas can read this document's pixels. Keep scripts disabled. -->
<iframe
  {...{ drawable: '' }}
  inert
  title={m.editor_preview()}
  width={size.width}
  height={size.height}
  sandbox="allow-same-origin"
  srcdoc={frame(slide, false, false)}
  onload={loaded}
></iframe>

<style>
  iframe { display: block; border: 0; pointer-events: none; }
</style>
