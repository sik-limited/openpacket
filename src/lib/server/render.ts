import { workspaceLocal } from './workspace.ts'
import { operationSignal, progress } from './operation'
import { m } from '#lib/paraglide/messages.js'
import { chromium, type Browser } from 'playwright'
import { existsSync } from 'node:fs'
import { frame } from '../render'
import type { Card, Project, Slide } from '../types'
import { defaultScale, getPageFormat, pdfSize, thumbnailScale, validExportSize } from '../page-format'
import { resolveActivePresentation } from '../domains/sequences/presentation'
import { db, source } from './db'
import { hydrateVersionAssets } from './domains/library/hydrate-assets'
import { preflight, type ExportIssue } from './domains/delivery/preflight'
import { verifyFile } from './domains/delivery/verify-file'
import { fitPdf, type PdfSetting } from './domains/delivery/fit-pdf'

let browser: Promise<Browser> | undefined
let timer: ReturnType<typeof setTimeout>
let busy = 0
const waiters: (() => void)[] = []
async function render(
  project: Project,
  card: Card,
  {
    type,
    scale,
    quality = 96,
    inspect = false,
    content
  }: {
    type: 'jpeg' | 'png' | 'pdf'
    scale: number
    quality?: number
    inspect?: boolean
    content?: Slide
  }
) {
  const signal = operationSignal()
  signal?.throwIfAborted()
  if (busy >= 3) await new Promise<void>((resolve) => waiters.push(resolve))
  busy++
  clearTimeout(timer)
  try {
    signal?.throwIfAborted()
    const resolved = content ?? resolveActivePresentation(project, card.id, source(card.version))
    const slide = hydrateVersionAssets(db(), card.version, resolved)
    const viewport = getPageFormat(project, card)
    const points = pdfSize(project, card)
    const installed = existsSync(chromium.executablePath())
    browser ??= chromium
      .launch({
        channel: installed ? 'chromium' : 'chrome',
        args: ['--enable-webgl', '--enable-unsafe-swiftshader']
      })
      .then((b) => {
        b.on('disconnected', () => {
          browser = undefined
        })
        return b
      })
      .catch((e) => {
        browser = undefined
        throw e
      })
    const b = await browser
    const ctx = await b.newContext({
      viewport,
      deviceScaleFactor: scale,
      offline: true,
      serviceWorkers: 'block',
      acceptDownloads: false
    })
    const closeOnAbort = () => void ctx.close().catch(() => {})
    const timeout = setTimeout(closeOnAbort, 20000)
    signal?.addEventListener('abort', closeOnAbort, { once: true })
    try {
      signal?.throwIfAborted()
      await ctx.route('**/*', (r) => r.abort())
      const page = await ctx.newPage()
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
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
              return /^(?:data|blob):/i.test(src) ? imageLabel : src.slice(0, 120) || imageLabel
            })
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
      return { bytes, observations }
    } finally {
      signal?.removeEventListener('abort', closeOnAbort)
      clearTimeout(timeout)
      await ctx.close()
    }
  } finally {
    busy--
    waiters.shift()?.()
    if (!busy)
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
export async function output(
  project: Project,
  cards: Card[],
  format: 'pdf' | 'png' | 'jpg',
  { scale = defaultScale, sizeLimit }: { scale?: number; sizeLimit?: number }
) {
  if (!cards.length) throw Error(m.app_render_no_pages())
  const pageIds = cards.map((card) => card.id)
  const textPdf = format === 'pdf' && project.type === 'resume'
  if (!textPdf && cards.some((card) => !validExportSize(project, card, scale)))
    throw Error(m.app_export_scale_error())
  const allIssues: ExportIssue[] = []
  async function capture(i: number, type: 'jpeg' | 'png' | 'pdf', setting: PdfSetting) {
    progress('rendering', i, cards.length)
    let result: Awaited<ReturnType<typeof render>>
    try {
      result = await render(project, cards[i], { type, ...setting, inspect: true })
    } catch (e) {
      operationSignal()?.throwIfAborted()
      const issue: ExportIssue = {
        pageId: pageIds[i],
        severity: 'error',
        code: e instanceof Error && /timeout|timed out|closed/i.test(e.message) ? 'timeout' : 'render',
        message: e instanceof Error ? e.message : m.app_render_error()
      }
      throw new ExportFailure(m.app_render_page_failed(), [...allIssues, issue])
    }
    const report = preflight([{ id: pageIds[i], ...result.observations }])
    allIssues.push(...report.issues)
    if (report.blocked) throw new ExportFailure(m.app_render_preflight_failed(), allIssues)
    return result.bytes
  }
  let bytes: Uint8Array, ext: string, mime: string
  let budget: { size: number; limit: number; overBy: number; fits: boolean; setting?: PdfSetting } | undefined
  if (textPdf) {
    const { PDFDocument } = await import('pdf-lib')
    const combined = await PDFDocument.create()
    for (const [i, card] of cards.entries()) {
      const bytes = await capture(i, 'pdf', { scale: 1, quality: 96 })
      const pdf = await PDFDocument.load(bytes)
      const [page] = await combined.copyPages(pdf, [0])
      const dimensions = pdfSize(project, card)
      page.setSize(dimensions.width, dimensions.height)
      combined.addPage(page)
    }
    bytes = await combined.save()
    if (sizeLimit !== undefined) {
      const size = bytes.byteLength
      budget = { size, limit: sizeLimit, overBy: Math.max(0, size - sizeLimit), fits: size <= sizeLimit }
    }
    ext = 'pdf'
    mime = 'application/pdf'
  } else if (format === 'pdf') {
    const generate = async (setting: PdfSetting) => {
      // Each pass replaces the previous pass's observations.
      allIssues.length = 0
      const { PDFDocument } = await import('pdf-lib')
      const doc = await PDFDocument.create()
      for (const [i, card] of cards.entries()) {
        const img = await doc.embedJpg(new Uint8Array(await capture(i, 'jpeg', setting)))
        const { width, height } = pdfSize(project, card)
        doc.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height })
      }
      return doc.save()
    }
    if (sizeLimit !== undefined) {
      const fit = await fitPdf(sizeLimit, generate, scale)
      bytes = fit.bytes
      budget = { size: fit.size, limit: fit.limit, overBy: fit.overBy, fits: fit.fits, setting: fit.setting }
    } else bytes = await generate({ scale, quality: 96 })
    ext = 'pdf'
    mime = 'application/pdf'
  } else {
    const type = format === 'png' ? 'png' : 'jpeg'
    const images: Uint8Array[] = []
    for (const i of cards.keys()) images.push(await capture(i, type, { scale, quality: 96 }))
    if (images.length === 1) {
      bytes = images[0]
      mime = 'image/' + type
      ext = format
    } else {
      const { zipSync } = await import('fflate')
      const files: Record<string, Uint8Array> = {}
      images.forEach((image, i) => (files[String(i + 1).padStart(3, '0') + '.' + format] = image))
      bytes = zipSync(files, { level: 0 })
      mime = 'application/zip'
      ext = 'zip'
    }
  }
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
  return { bytes, mime, ext, report: { issues: allIssues, verification, budget, pageIds } }
}
