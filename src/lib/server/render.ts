import { takeHost, releaseHost, forgetHosts, mountThumbnail } from './thumbnail-pages'
import { workspaceLocal } from './workspace.ts'
import { operationSignal, progress } from './operation'
import { m } from '#lib/paraglide/messages.js'
import { chromium, type Browser, type CDPSession, type Page } from 'playwright'
import { versionAssets } from './domains/library/asset-refs'
import { resolveAssetUrls } from '../domains/library/asset-references'
import { existsSync } from 'node:fs'
import { frame } from '../render'
import type { Card, Project, Slide } from '../types'
import {
  defaultScale,
  getPageFormat,
  pageSizeOf,
  pdfSize,
  thumbnailScale,
  validExportSize
} from '../page-format'
import { resolveActivePresentation } from '../domains/sequences/presentation'
import { db, source } from './db'
import { hydrateVersionAssets } from './domains/library/hydrate-assets'
import { preflight, type ExportIssue } from './domains/delivery/preflight'
import { RenderSlots } from './domains/delivery/render-slots'
import { writeImageArchive } from './domains/delivery/image-archive'
import { validImage, verifyFile } from './domains/delivery/verify-file'
import { fitPdfBatched, pdfSettings, type PdfSetting } from './domains/delivery/fit-pdf'
import { dedupePdf } from './domains/delivery/dedupe-pdf'
import { optimizeImages, type ImageCache, type ImageOptions } from './domains/delivery/optimize-images'

let browser: Promise<Browser> | undefined
// Three renders at once measured fastest on an 8-core machine; four and six only added contention.
const LIMIT = 3
// Parse one slide at a time and yield periodically when saving the full document.
const fastLoad = { parseSpeed: Infinity }
const fastSave = { objectsPerTick: 250 }
const assetOrigin = 'http://render.invalid'
type LaneState = { root: string; slide: string; assets: Map<string, { mime: string; bytes: Uint8Array }> }
const laneState = new WeakMap<Page, LaneState>()
// Share tabs only between static slides in the same export pass and at the same scale.
// A pass owns its idle tabs and closes them on success, cancellation or failure.
type ExportPool = { idle: Page[]; closed: boolean }
async function closeLane(page: Page) {
  const ctx = page.context()
  const owner = ctx.browser()
  if (!(await settles(ctx.close(), 10000)) && owner) discard(owner)
}
async function openLane(page: Page) {
  await page.route(assetOrigin + '/', (r) =>
    r.fulfill({ contentType: 'text/html', body: laneState.get(page)!.root })
  )
  await page.route(assetOrigin + '/slide', (r) =>
    r.fulfill({ contentType: 'text/html; charset=utf-8', body: laneState.get(page)!.slide })
  )
  await page.route(assetOrigin + '/asset/*', (r) => {
    const asset = laneState.get(page)?.assets.get(
      r
        .request()
        .url()
        .slice((assetOrigin + '/asset/').length)
    )
    if (!asset) return r.abort()
    return r.fulfill({
      status: 200,
      headers: { 'content-type': asset.mime, 'access-control-allow-origin': '*' },
      body: Buffer.from(asset.bytes.buffer, asset.bytes.byteOffset, asset.bytes.byteLength)
    })
  })
}
/** Like hydrateVersionAssets, but the frame fetches each asset as binary instead of parsing base64. */
function linkVersionAssets<T extends Slide>(version: number, source: T) {
  const sql = db()
  const rows = versionAssets(sql, version)
  const count = Number(
    sql.prepare('SELECT count(*) AS n FROM version_assets WHERE version=?').get(version)?.n
  )
  if (count !== rows.length) throw Error(m.app_snapshot_asset_missing())
  const assets = new Map(rows.map((a) => [a.hash, { mime: a.mime, bytes: a.bytes }]))
  const linked = resolveAssetUrls(source, (hash) => {
    if (!assets.has(hash)) throw Error(m.app_library_unlinked_asset({ hash }))
    return assetOrigin + '/asset/' + hash
  })
  return { source: linked, assets }
}
/** Resolve true once the promise settles, or false after the time limit. */
function settles(promise: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise.then(
      () => true,
      () => true
    ),
    new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ms)))
  ]).finally(() => clearTimeout(timer))
}
/** Reject after the time limit, calling onTimeout so the stuck resource can be thrown away. */
function within<T>(promise: Promise<T>, ms: number, onTimeout: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout()
        reject(Error(m.app_export_page_timeout()))
      }, ms)
    })
  ]).finally(() => clearTimeout(timer))
}
function discard(b: Browser) {
  forgetHosts(b)
  void b.close().catch(() => {})
}
let timer: ReturnType<typeof setTimeout>
const slots = new RenderSlots(LIMIT)
/** Width and height from a JPEG's frame header. */
function jpegSize(bytes: Uint8Array) {
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i] !== 0xff) return undefined
    const marker = bytes[i + 1]
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] }
    i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3])
  }
  return undefined
}
/**
 * Capture further JPEG settings from a slide that is already loaded. A different device scale is
 * applied the way Playwright applies it when it creates the context, so the page is painted
 * again at that scale instead of being loaded again. Slides whose content could depend on the
 * scale when it loads (scripts, canvases, srcset, image-set, resolution queries) are left out.
 */
async function captureMore(
  page: Page,
  slide: Slide,
  viewport: { width: number; height: number },
  scale: number,
  settings: PdfSetting[]
) {
  const extras: (Uint8Array | undefined)[] = []
  if (!settings.length) return extras
  const rescalable =
    !slide.js.trim() &&
    !/<(?:script|canvas|picture|iframe|object|embed)\b|\ssrcset\s*=|image-set\(|resolution|device-pixel-ratio/i.test(
      slide.html + slide.css
    )
  let cdp: CDPSession | undefined
  try {
    for (const setting of settings) {
      let shot: Uint8Array | undefined
      if (setting.scale === scale)
        shot = await page.screenshot({ type: 'jpeg', quality: setting.quality, timeout: 10000 })
      else if (rescalable) {
        // Chromium paints the page again at this absolute scale (not relative to the tab) for this
        // one capture; the tab keeps its own scale.
        cdp ??= await page.context().newCDPSession(page)
        const { data } = await cdp.send('Page.captureScreenshot', {
          format: 'jpeg',
          quality: setting.quality,
          clip: { x: 0, y: 0, width: viewport.width, height: viewport.height, scale: setting.scale }
        })
        shot = Buffer.from(data, 'base64')
      }
      // Keep a capture only when it has the pixel size of its scale; otherwise the caller
      // loads the slide again at that scale.
      const size = shot && jpegSize(shot)
      extras.push(
        size?.width === Math.round(viewport.width * setting.scale) &&
          size.height === Math.round(viewport.height * setting.scale)
          ? shot
          : undefined
      )
    }
  } finally {
    await cdp?.detach().catch(() => {})
  }
  return extras
}
async function render(
  project: Project,
  card: Card,
  {
    type,
    scale,
    quality = 96,
    inspect = false,
    verifyCapture = false,
    content,
    also = [],
    pool,
    images
  }: {
    type: 'jpeg' | 'png' | 'pdf'
    scale: number
    quality?: number
    inspect?: boolean
    verifyCapture?: boolean
    content?: Slide
    /** More JPEG settings to capture from the same loaded slide; undefined where it could not. */
    also?: PdfSetting[]
    pool?: ExportPool
    /** Fit a vector page's images to a print resolution before printing it. */
    images?: { options: ImageOptions; cache: ImageCache }
  }
) {
  const signal = operationSignal()
  signal?.throwIfAborted()
  await slots.acquire(!inspect, signal)
  clearTimeout(timer)
  try {
    signal?.throwIfAborted()
    const resolved = content ?? resolveActivePresentation(project, card.id, source(card.version))
    const linked = inspect ? linkVersionAssets(card.version, resolved) : undefined
    const slide = linked?.source ?? hydrateVersionAssets(db(), card.version, resolved)
    const viewport = getPageFormat(project, card)
    const points = pdfSize(project, card)
    const installed = existsSync(chromium.executablePath())
    browser ??= chromium
      .launch({
        channel: installed ? 'chromium' : 'chrome',
        // A sandboxed slide iframe otherwise runs in its own process, where Chromium applies
        // deviceScaleFactor twice: at scale 1.5 a 1920px slide gets a 1280px viewport and the
        // export loses its right and bottom thirds. The sandbox attribute still applies.
        args: ['--enable-webgl', '--enable-unsafe-swiftshader', '--disable-features=IsolateSandboxedIframes']
      })
      .then((b) => {
        const launched = browser
        b.on('disconnected', () => {
          forgetHosts(b)
          if (browser === launched) browser = undefined
        })
        return b
      })
      .catch((e) => {
        browser = undefined
        throw e
      })
    const launching = browser
    const b = await within(launching, 30000, () => {
      if (browser === launching) browser = undefined
    })
    const reusable =
      slide.css.length + slide.html.length <= 4 * 1024 * 1024 &&
      !slide.js.trim() &&
      !/<(?:script|iframe|object|embed|video|audio|meta)\b|\son[a-z]+\s*=/i.test(slide.html)
    const host =
      !inspect && type === 'jpeg' && reusable ? takeHost(b, project.id, viewport, scale) : undefined
    const useLane = inspect
    const shared = inspect && reusable ? pool : undefined
    let lane: Page | undefined
    while (shared?.idle.length) {
      const candidate = shared.idle.pop()!
      if (!candidate.isClosed() && candidate.context().browser() === b) {
        lane = candidate
        break
      }
      void closeLane(candidate)
    }
    let retained = false
    const ctx =
      host?.page?.context() ??
      lane?.context() ??
      (await within(
        b.newContext({
          viewport,
          deviceScaleFactor: scale,
          offline: true,
          serviceWorkers: 'block',
          acceptDownloads: false
        }),
        10000,
        () => discard(b)
      ))
    // Closing a context normally rejects whatever the page is doing, but a context can also hang
    // while closing, and then so does every page call. Racing the work against cancellation and
    // the time limit frees the render slot either way.
    let stop: (reason: unknown) => void = () => {}
    const stopped = new Promise<never>((_, reject) => (stop = reject))
    stopped.catch(() => {})
    const onAbort = () => stop(signal?.reason)
    const timeout = setTimeout(() => stop(Error(m.app_export_page_timeout())), 20000)
    signal?.addEventListener('abort', onAbort, { once: true })
    let settled = false
    const work = async () => {
      if (!host?.page && !lane) await ctx.route('**/*', (r) => r.abort())
      const fresh = useLane && !lane
      const page = host?.page ?? lane ?? (await ctx.newPage())
      if (useLane) {
        lane = page
        laneState.set(page, {
          root: `<body style="margin:0"><iframe width="${viewport.width}" height="${viewport.height}" style="display:block;border:none" sandbox="allow-scripts" src="/slide"></iframe></body>`,
          slide: frame(slide, inspect, true, linked ? assetOrigin : ''),
          assets: linked?.assets ?? new Map()
        })
        if (fresh) {
          await openLane(page)
          await page.emulateMedia({ media: 'screen' })
        } else await page.setViewportSize(viewport)
      }
      const errors: string[] = []
      const onError = (e: Error) => errors.push(e.message)
      page.on('pageerror', onError)
      const current = host ? { key: host.key, head: host.head, page } : undefined
      if (current) {
        await mountThumbnail(current, frame(slide))
      } else if (useLane) {
        await page.goto(assetOrigin + '/', { waitUntil: 'load' })
      } else {
        await page.route('http://render.invalid/', (r) =>
          r.fulfill({
            contentType: 'text/html',
            body: `<body style="margin:0"><iframe width="${viewport.width}" height="${viewport.height}" style="display:block;border:none" sandbox="allow-scripts" src="/slide"></iframe></body>`
          })
        )
        await page.route('http://render.invalid/slide', (r) =>
          r.fulfill({ contentType: 'text/html; charset=utf-8', body: frame(slide, inspect) })
        )
        if (type === 'pdf') await page.emulateMedia({ media: 'screen' })
        await page.goto('http://render.invalid/', { waitUntil: 'load' })
      }
      if (images && type === 'pdf' && lane && linked?.assets.size) {
        await page
          .frames()[1]
          .evaluate(
            () => (window as unknown as { __portfolioRenderReady: Promise<unknown> }).__portfolioRenderReady
          )
        if (errors.length) throw Error(slide.title + ' — ' + errors[0])
        const size = pageSizeOf(project, card)
        const changed = await optimizeImages(
          page,
          linked.assets,
          images.options,
          images.cache,
          {
            longEdge: Math.max(viewport.width, viewport.height),
            longEdgeInches: size.unit === 'mm' ? Math.max(size.width, size.height) / 25.4 : undefined
          },
          assetOrigin
        )
        if (changed) {
          // Load the slide again so it shows, and prints, the smaller images.
          await page.goto(assetOrigin + '/', { waitUntil: 'load' })
        }
      }
      const observations = await page.frames()[1].evaluate(
        async ({ inspect, imageLabel, requiredLabel }) => {
          const readiness = await (
            window as unknown as {
              __portfolioRenderReady: Promise<{ failures: { kind: string; value: string }[] }>
            }
          ).__portfolioRenderReady
          const missingImages = [...document.images]
            .filter((img) => !img.complete || !img.naturalWidth)
            .map((img) => {
              const src = img.getAttribute('src') || ''
              return /^(?:data:|blob:|http:\/\/render\.invalid\/)/i.test(src)
                ? imageLabel
                : src.slice(0, 120) || imageLabel
            })
          if (inspect) {
            // A CSS image does not appear in document.images. Decode each visible URL
            // once, including generated content, without echoing data URLs in reports.
            const sources = new Set<string>()
            const collect = (style: CSSStyleDeclaration) => {
              for (const value of [style.backgroundImage, style.maskImage, style.borderImageSource]) {
                if (!value || value === 'none') continue
                for (const match of value.matchAll(/url\("([^"]+)"\)/g)) {
                  if (!match[1].startsWith('#') && !match[1].startsWith(location.href + '#'))
                    sources.add(match[1])
                }
              }
            }
            for (const el of document.querySelectorAll('*')) {
              if (!el.getClientRects().length) continue
              const style = getComputedStyle(el)
              if (style.visibility === 'hidden' || style.opacity === '0') continue
              collect(style)
              for (const pseudo of ['::before', '::after']) {
                const generated = getComputedStyle(el, pseudo)
                if (generated.content !== 'none' && generated.display !== 'none') collect(generated)
              }
            }
            const urls = sources.values()
            const decode = async () => {
              for (const url of urls) {
                const probe = new Image()
                probe.src = url
                try {
                  await probe.decode()
                } catch {
                  if (!missingImages.includes(imageLabel)) missingImages.push(imageLabel)
                }
              }
            }
            await Promise.all(Array.from({ length: Math.min(4, sources.size) }, decode))
          }
          const missingFonts = [...document.fonts]
            .filter((font) => font.status === 'error')
            .map((font) => font.family)
          let bodyClipped = false,
            decorationClipped = false
          if (inspect) {
            const clipped = (rect: DOMRect, element: Element, includeSelf = false) => {
              if (rect.width <= 0 || rect.height <= 0) return false
              const epsilon = 1
              if (
                rect.left < -epsilon ||
                rect.top < -epsilon ||
                rect.right > innerWidth + epsilon ||
                rect.bottom > innerHeight + epsilon
              )
                return true
              for (
                let parent: Element | null = includeSelf ? element : element.parentElement;
                parent;
                parent = parent.parentElement
              ) {
                const style = getComputedStyle(parent),
                  box = parent.getBoundingClientRect()
                const left = box.left + parent.clientLeft,
                  top = box.top + parent.clientTop
                const right = left + parent.clientWidth,
                  bottom = top + parent.clientHeight
                if (
                  (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
                  (rect.left < left - epsilon || rect.right > right + epsilon)
                )
                  return true
                if (
                  (style.overflowY === 'hidden' || style.overflowY === 'clip') &&
                  (rect.top < top - epsilon || rect.bottom > bottom + epsilon)
                )
                  return true
              }
              return false
            }
            for (const element of document.querySelectorAll('body *')) {
              let visible = true
              for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
                const style = getComputedStyle(ancestor)
                if (
                  style.display === 'none' ||
                  style.visibility === 'hidden' ||
                  Number(style.opacity) === 0
                ) {
                  visible = false
                  break
                }
              }
              if (!visible) continue
              for (const node of element.childNodes) {
                if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue
                const range = document.createRange()
                range.selectNodeContents(node)
                if ([...range.getClientRects()].some((rect) => clipped(rect, element, true)))
                  bodyClipped = true
              }
              if (
                !element.children.length &&
                !element.textContent?.trim() &&
                !['SCRIPT', 'STYLE', 'BR', 'META', 'LINK'].includes(element.tagName) &&
                clipped(element.getBoundingClientRect(), element)
              )
                decorationClipped = true
            }
          }
          const emptyFields = [...document.querySelectorAll('[data-required]')]
            .filter((element) => !element.textContent?.trim())
            .map((element) => element.getAttribute('data-required') || requiredLabel)
          const renderError = readiness.failures.find((item) => item.kind === 'script')?.value
          const missingVideos = readiness.failures
            .filter((item) => item.kind === 'video')
            .map((item) => item.value)
          return {
            missingImages,
            missingFonts,
            missingVideos,
            renderError,
            bodyClipped,
            decorationClipped,
            emptyFields
          }
        },
        { inspect, imageLabel: m.app_render_unnamed_image(), requiredLabel: m.app_render_required_field() }
      )
      if (errors.length) throw Error(slide.title + ' — ' + errors[0])
      if (observations.renderError) throw Error(slide.title + ' — ' + observations.renderError)
      const bytes =
        type === 'pdf'
          ? await page.pdf({
              width: points.width / 72 + 'in',
              height: points.height / 72 + 'in',
              printBackground: true,
              pageRanges: '1',
              tagged: true
            })
          : await page.screenshot({
              type,
              quality: type === 'jpeg' ? quality : undefined,
              timeout: 10000
            })
      if (verifyCapture && type !== 'pdf') {
        if (!validImage(bytes, type === 'png' ? 'png' : 'jpg')) throw Error(m.app_export_image_format())
        // Use the existing renderer and a binary route instead of a second
        // browser or a base64 copy. Decode in the trusted parent document.
        const url = assetOrigin + '/capture'
        await page.route(url, (route) => route.fulfill({ body: bytes, contentType: 'image/' + type }), {
          times: 1
        })
        const size = await page.evaluate(async (url) => {
          const bitmap = await createImageBitmap(await (await fetch(url)).blob())
          const size = { width: bitmap.width, height: bitmap.height }
          bitmap.close()
          return size
        }, url)
        if (
          Math.abs(size.width - viewport.width * scale) > 1 ||
          Math.abs(size.height - viewport.height * scale) > 1
        )
          throw Error(m.app_export_image_format())
      }
      const extras = await captureMore(page, slide, viewport, scale, type === 'jpeg' && lane ? also : [])
      if (current && !page.isClosed() && !settled) {
        await page.evaluate(() => document.body.replaceChildren())
        if (!settled) {
          page.off('pageerror', onError)
          releaseHost(current)
          retained = true
        }
      }
      if (lane && shared && !settled) {
        page.off('pageerror', onError)
        laneState.delete(page)
        retained = true
      }
      return { bytes, observations, extras }
    }
    try {
      signal?.throwIfAborted()
      const task = work()
      task.catch(() => {})
      return await Promise.race([task, stopped])
    } finally {
      settled = true
      signal?.removeEventListener('abort', onAbort)
      clearTimeout(timeout)
      // A context that will not close would hold its render slot forever and stall every later
      // export, so give up on it and replace the whole browser instead.
      if (retained && lane && shared && !shared.closed) shared.idle.push(lane)
      else if ((!retained || lane) && !(await settles(ctx.close(), 10000))) discard(b)
    }
  } finally {
    slots.release()
    if (slots.idle)
      timer = setTimeout(() => {
        const b = browser
        browser = undefined
        void b?.then((x) => x.close())
      }, 60000)
  }
}
// A single immutable source can appear at multiple sizes across project revisions.
const pendingThumbnails = workspaceLocal(() => new Map<string, Promise<Buffer>>())
const cachedPresentations = workspaceLocal(() => new Map<string, Promise<Buffer>>())
const thumbnailCache = workspaceLocal(() => {
  const sql = db()
  sql.exec(`CREATE TABLE IF NOT EXISTS thumbnail_cache (
      version INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
      scale REAL NOT NULL, bytes BLOB NOT NULL, used INTEGER NOT NULL,
      PRIMARY KEY(version, width, height, scale)
    ) WITHOUT ROWID`)
  return sql
})
function originalThumbnail(project: Project, card: Card, content?: Slide) {
  const { version } = card
  const { width, height } = getPageFormat(project, card)
  const scale = thumbnailScale(project, card)
  const key = JSON.stringify([version, width, height, scale])
  const pending = pendingThumbnails()
  const existing = pending.get(key)
  if (existing) return existing
  const sql = thumbnailCache()
  const row = sql
    .prepare('SELECT bytes FROM thumbnail_cache WHERE version=? AND width=? AND height=? AND scale=?')
    .get(version, width, height, scale)
  if (row) return Promise.resolve(Buffer.from(row.bytes as Uint8Array))
  const task = render(project, card, { type: 'jpeg', scale, content: content ?? source(version) })
    .then(({ bytes }) => {
      // A render that was already in flight may finish after the project was deleted.
      if (!sql.prepare('SELECT 1 FROM projects WHERE id=?').get(project.id)) return bytes
      sql
        .prepare('INSERT OR REPLACE INTO thumbnail_cache VALUES(?,?,?,?,?,?)')
        .run(version, width, height, scale, bytes, Date.now())
      sql.exec(
        'DELETE FROM thumbnail_cache WHERE (version,width,height,scale) IN (SELECT version,width,height,scale FROM thumbnail_cache ORDER BY used DESC LIMIT -1 OFFSET 2048)'
      )
      return bytes
    })
    .finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}
export function thumbnail(project: Project, version: number, pageId?: string | null) {
  const card = project.pages.find((page) => page.version === version && (!pageId || page.id === pageId))
  if (!card) throw Error(m.app_render_version_mismatch())
  if (!pageId) return originalThumbnail(project, card)
  const original = source(version)
  const resolved = resolveActivePresentation(project, pageId, original)
  if (resolved.html === original.html && resolved.css === original.css && resolved.js === original.js)
    return originalThumbnail(project, card, original)
  const key = JSON.stringify([
    project.id,
    project.revision,
    project.activeGroupId ?? null,
    pageId,
    version,
    getPageFormat(project, card),
    thumbnailScale(project, card)
  ])
  const presentationThumbs = cachedPresentations()
  const existing = presentationThumbs.get(key)
  if (existing) return existing
  const task = render(project, card, {
    type: 'jpeg',
    scale: thumbnailScale(project, card),
    quality: 85,
    content: resolved
  })
    .then((result) => result.bytes)
    .catch((error) => {
      presentationThumbs.delete(key)
      throw error
    })
  presentationThumbs.set(key, task)
  if (presentationThumbs.size > 256) presentationThumbs.delete(presentationThumbs.keys().next().value!)
  return task
}
export class ExportFailure extends Error {
  constructor(
    message: string,
    public issues: ExportIssue[]
  ) {
    super(message)
  }
}
// Rendering is parallel, consumption is ordered. Workers wait for their turn
// before taking another slide, so a slow first slide cannot buffer the deck.
async function ordered<T>(
  count: number,
  limit: number,
  renderOne: (i: number) => Promise<T>,
  consume: (i: number, page: T) => Promise<void>
) {
  let next = 0,
    failed = false
  let tail = Promise.resolve()
  const worker = async () => {
    while (next < count && !failed) {
      const i = next++
      const previous = tail
      const page = renderOne(i)
      // Install both handlers immediately even when a later slide fails first.
      tail = Promise.all([previous, page]).then(([, value]) => consume(i, value))
      try {
        await tail
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  const workers = Array.from({ length: Math.min(limit, count) }, worker)
  try {
    await Promise.all(workers)
  } finally {
    // Never close a file while a preceding write is still in flight.
    await Promise.allSettled(workers)
  }
}
export async function output(
  project: Project,
  cards: Card[],
  format: 'pdf' | 'png' | 'jpg',
  {
    scale = defaultScale,
    sizeLimit,
    vector = false,
    quality = 96,
    images,
    path
  }: {
    path: string
    scale?: number
    sizeLimit?: number
    vector?: boolean
    quality?: number
    images?: ImageOptions
  }
) {
  if (!cards.length) throw Error(m.app_render_no_pages())
  const pageIds = cards.map((card) => card.id)
  const textPdf = format === 'pdf' && (project.type === 'resume' || vector)
  if (!textPdf && cards.some((card) => !validExportSize(project, card, scale)))
    throw Error(m.app_export_scale_error())
  // Reuse resized assets within this export.
  const imageWork = images ? { options: images, cache: new Map() as ImageCache } : undefined
  // Issues are kept per page so parallel renders still report them in slide order.
  let pageIssues: ExportIssue[][] = []
  const collected = () => pageIssues.flat()
  // Three matches the renderer's own browser-context limit.
  const concurrency = LIMIT
  let attempt = 0
  const adjustments = Math.ceil(pdfSettings(scale, quality).filter((s) => s.scale !== scale).length / 2)
  async function captureAll(
    type: 'jpeg' | 'png' | 'pdf',
    setting: PdfSetting,
    onPage: (i: number, shots: Uint8Array[]) => Promise<void>,
    also: PdfSetting[] = []
  ) {
    pageIssues = cards.map(() => [])
    let done = 0
    if (attempt) progress('adjusting', attempt, adjustments)
    else progress('rendering', 0, cards.length)
    const pool: ExportPool = { idle: [], closed: false }
    const rendering = ordered(
      cards.length,
      concurrency,
      async (i) => {
        let result: Awaited<ReturnType<typeof render>>
        try {
          result = await render(project, cards[i], {
            type,
            ...setting,
            inspect: true,
            verifyCapture: format !== 'pdf',
            pool,
            also,
            images: type === 'pdf' ? imageWork : undefined
          })
        } catch (e) {
          operationSignal()?.throwIfAborted()
          const issue: ExportIssue = {
            pageId: pageIds[i],
            severity: 'error',
            code: e instanceof Error && /timeout|timed out|closed/i.test(e.message) ? 'timeout' : 'render',
            message: e instanceof Error ? e.message : m.app_render_error()
          }
          throw new ExportFailure(m.app_render_page_failed(), [...collected(), issue])
        }
        const report = preflight([{ id: pageIds[i], ...result.observations }])
        pageIssues[i] = report.issues
        if (report.blocked) throw new ExportFailure(m.app_render_preflight_failed(), collected())
        // A slide that could not be rescaled in place is loaded again for each missing setting.
        const shots: Uint8Array[] = [result.bytes]
        for (const [k, setting] of also.entries())
          shots.push(
            result.extras[k] ??
              (await render(project, cards[i], { type, ...setting, inspect: true })
                .then((again) => again.bytes)
                .catch((e) => {
                  operationSignal()?.throwIfAborted()
                  throw new ExportFailure(m.app_render_page_failed(), [
                    ...collected(),
                    {
                      pageId: pageIds[i],
                      severity: 'error',
                      code: 'render',
                      message: e instanceof Error ? e.message : m.app_render_error()
                    }
                  ])
                }))
          )
        if (!attempt) progress('rendering', ++done, cards.length)
        return shots
      },
      async (i, shots) => {
        operationSignal()?.throwIfAborted()
        await onPage(i, shots)
      }
    )
    try {
      return await rendering
    } finally {
      pool.closed = true
      await Promise.all(pool.idle.splice(0).map(closeLane))
    }
  }
  let bytes: Uint8Array | undefined, ext: string, mime: string
  let budget: { size: number; limit: number; overBy: number; fits: boolean; setting?: PdfSetting } | undefined
  if (textPdf) {
    const { PDFDocument } = await import('pdf-lib')
    const combined = await PDFDocument.create()
    const append = async (i: number, bytes: Uint8Array) => {
      const pdf = await PDFDocument.load(bytes, fastLoad)
      const [page] = await combined.copyPages(pdf, [0])
      const dimensions = pdfSize(project, cards[i])
      page.setSize(dimensions.width, dimensions.height)
      combined.addPage(page)
    }
    await captureAll('pdf', { scale: 1, quality: 96 }, (i, [page]) => append(i, page))
    progress('assembling', cards.length, cards.length)
    if (cards.length > 1) dedupePdf(combined)
    bytes = await combined.save(fastSave)
    if (sizeLimit !== undefined) {
      const size = bytes.byteLength
      budget = { size, limit: sizeLimit, overBy: Math.max(0, size - sizeLimit), fits: size <= sizeLimit }
    }
    ext = 'pdf'
    mime = 'application/pdf'
  } else if (format === 'pdf') {
    const { PDFDocument } = await import('pdf-lib')
    const generate = async (settings: PdfSetting[]) => {
      const docs = await Promise.all(settings.map(() => PDFDocument.create()))
      await captureAll(
        'jpeg',
        settings[0],
        async (i, shots) => {
          const { width, height } = pdfSize(project, cards[i])
          for (const [k, doc] of docs.entries()) {
            const shot = shots[k]
            const img = await doc.embedJpg(shot.byteOffset === 0 ? shot : new Uint8Array(shot))
            doc.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height })
          }
        },
        settings.slice(1)
      )
      if (sizeLimit === undefined) progress('assembling', cards.length, cards.length)
      const files: Uint8Array[] = []
      for (const doc of docs) {
        operationSignal()?.throwIfAborted()
        files.push(await doc.save(fastSave))
      }
      attempt++
      return files
    }
    if (sizeLimit !== undefined) {
      const fit = await fitPdfBatched(sizeLimit, generate, scale, quality)
      bytes = fit.bytes
      budget = { size: fit.size, limit: fit.limit, overBy: fit.overBy, fits: fit.fits, setting: fit.setting }
    } else [bytes] = await generate([{ scale, quality }])
    ext = 'pdf'
    mime = 'application/pdf'
  } else {
    const type = format === 'png' ? 'png' : 'jpeg'
    if (cards.length > 1) {
      const archive = await writeImageArchive(
        path,
        format,
        cards.length,
        async (append) => {
          await captureAll(type, { scale, quality }, (i, [image]) => append(i, image))
          progress('assembling', cards.length, cards.length)
        },
        operationSignal()
      )
      progress('verifying', cards.length, cards.length)
      const verification = { bytes: archive.size, pageCount: cards.length, valid: true, issues: [] }
      return {
        archiveHash: archive.hash,
        mime: 'application/zip',
        ext: 'zip',
        report: { issues: collected(), verification, pageIds }
      }
    }
    await captureAll(type, { scale, quality }, async (_, [image]) => {
      bytes = image
    })
    mime = 'image/' + type
    ext = format
  }
  if (!bytes) throw Error(m.app_export_empty_file())
  progress('verifying', cards.length, cards.length)
  const verification = await verifyFile(bytes, format, pageIds)
  if (!verification.valid)
    throw new ExportFailure(
      m.app_render_file_check_failed(),
      verification.issues.map((issue) => ({
        pageId: issue.pageId ?? '',
        severity: 'error',
        code: issue.code,
        message: issue.message
      }))
    )
  return { bytes, mime, ext, report: { issues: collected(), verification, budget, pageIds } }
}
