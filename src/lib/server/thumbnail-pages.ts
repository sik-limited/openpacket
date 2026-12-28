import type { Browser, Page } from 'playwright'
import { createHash } from 'node:crypto'
import { workspaceId } from './workspace.ts'

// Only share the empty host page between static thumbnails of one document.
// Every slide still gets a new opaque-origin sandbox. Never pool exports or user scripts.
type Host = { key: string; page: Page; head?: string }
const idle: Host[] = []

export function takeHost(
  browser: Browser,
  projectId: string,
  viewport: { width: number; height: number },
  scale: number
) {
  const key = JSON.stringify([workspaceId(), projectId, viewport.width, viewport.height, scale])
  const index = idle.findIndex(
    (host) => host.key === key && host.page.context().browser() === browser && !host.page.isClosed()
  )
  if (index !== -1) return idle.splice(index, 1)[0]
  return { key, page: undefined, head: undefined }
}

export function releaseHost(host: Host) {
  if (host.page.isClosed()) return
  if (idle.length >= 3)
    void idle
      .shift()!
      .page.context()
      .close()
      .catch(() => {})
  idle.push(host)
}

export function forgetHosts(browser: Browser) {
  for (let i = idle.length - 1; i >= 0; i--)
    if (idle[i].page.context().browser() === browser) idle.splice(i, 1)
}

export async function mountThumbnail(host: Host, html: string) {
  if (!host.head) {
    // Give srcdoc a stable base URL and site, matching the isolated export host.
    await host.page.route('http://render.invalid/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"></body>' })
    )
    await host.page.goto('http://render.invalid/')
  }
  // The generated head contains the stylesheet, runtime and bundled fonts. Avoid
  // serializing the same multi-MB base64 font over Playwright on each slide.
  const split = Math.max(0, html.indexOf('</head><body>'))
  const head = html.slice(0, split)
  const digest = createHash('sha256').update(head).digest('base64url')
  await host.page.evaluate(
    ({ head, body }) => {
      const state = window as Window & { thumbnailHead?: string }
      if (head !== null) state.thumbnailHead = head
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', 'allow-scripts')
      frame.style.cssText = 'display:block;border:none;width:100vw;height:100vh'
      frame.srcdoc = state.thumbnailHead! + body
      const loaded = new Promise<void>((resolve) => (frame.onload = () => resolve()))
      document.body.replaceChildren(frame)
      return loaded
    },
    { head: host.head === digest ? null : head, body: html.slice(split) }
  )
  host.head = digest
}
