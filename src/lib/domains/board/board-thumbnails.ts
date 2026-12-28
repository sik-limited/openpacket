import { m } from '#lib/paraglide/messages.js'
import { fitSlideCaption } from './model/slide-captions'
import { editorThumb } from '../../client'
import type { Card, Project } from '../../types'
import { thumbnailMaxEdge, thumbnailSize } from '../../page-format'
import type { ThumbnailSources } from './thumbnail-sources'
import { ThumbnailCache } from './thumbnail-cache'

const sizes = [thumbnailMaxEdge, 240, 128, 64, 32, 16]
const budget = 32 * 1024 * 1024
const fullSize = thumbnailMaxEdge ** 2 * 4
const concurrentThumbnails = 3

export class BoardThumbnails {
  constructor(private sources: ThumbnailSources) {}
  private cache = new ThumbnailCache<ImageBitmap>(budget, concurrentThumbnails, (bitmap) => bitmap.close())
  private loading = new Set<string>()
  // Only cache keys are retained here. The byte-budgeted LRU owns every bitmap.
  private lastPaint = new Map<string, { key: string; format: string }>()
  private scale = 1
  private bytesPerImage = fullSize

  begin(scale: number, count: number) {
    // Reserve room for full JPEG decodes while the visible bitmaps stay resident.
    this.scale = scale
    this.bytesPerImage = (budget - concurrentThumbnails * fullSize) / Math.max(count, 1)
  }

  draw(
    ctx: CanvasRenderingContext2D,
    card: Card,
    project: Project,
    visible: Set<string>,
    width: number,
    height: number,
    redraw: () => void
  ) {
    const source = thumbnailSize(project, card)
    const format = `${source.width}x${source.height}`
    const sourceEdge = Math.max(source.width, source.height)
    const edgeLimit = Math.min(
      sourceEdge * Math.sqrt(this.bytesPerImage / (4 * source.width * source.height)),
      Math.max(width, height) * this.scale * 1.9
    )
    const edge =
      sourceEdge <= edgeLimit
        ? sourceEdge
        : (sizes.find((size) => size <= edgeLimit) ?? Math.min(16, sourceEdge))
    const prefix = `${card.id}:${card.version}:${card.previewKey ?? ''}:${format}:`
    const key = prefix + edge
    visible.add(key)
    let painted = key
    let image = this.cache.get(key)
    if (!image) {
      if (!this.loading.has(key)) this.load(key, card, project, source, edge / sourceEdge, redraw)
      for (const size of [sourceEdge, ...sizes]) {
        painted = prefix + size
        image = this.cache.get(painted)
        if (image) break
      }
      // Hold the last successfully painted bitmap until the replacement is decoded.
      if (!image) {
        const previous = this.lastPaint.get(card.id)
        if (previous?.format === format) {
          painted = previous.key
          image = this.cache.get(previous.key)
        }
      }
    }
    if (image) {
      visible.add(painted)
      this.lastPaint.set(card.id, { key: painted, format })
      ctx.drawImage(image, 0, 0, width, height)
    } else if (width * this.scale >= 60 && height * this.scale >= 30) {
      // Make cards identifiable while their first JPEG is being generated.
      ctx.save()
      ctx.font = `500 ${Math.min(14, width / 10)}px -apple-system, sans-serif`
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      ctx.fillStyle = '#64646c'
      const label = fitSlideCaption(card.title, width * 0.86, (text) => ctx.measureText(text).width)
      if (label) ctx.fillText(label.text, width / 2, height / 2)
      ctx.restore()
    }
  }

  private load(
    key: string,
    card: Card,
    project: Project,
    source: { width: number; height: number },
    scale: number,
    redraw: () => void
  ) {
    const url = editorThumb(project, card)
    // Device-scale rounding can put the encoded edge one pixel above the expected dimensions.
    const maxWidth = Math.min(thumbnailMaxEdge, source.width + 1)
    const maxHeight = Math.min(thumbnailMaxEdge, source.height + 1)
    this.loading.add(key)
    void this.cache
      .load(
        key,
        async (signal) => {
          const { blob, width, height } = await this.sources.read(url, signal)
          if (width > maxWidth || height > maxHeight) throw Error(m.app_thumbnail_dimensions())
          signal.throwIfAborted()
          const bitmap = await createImageBitmap(blob, {
            resizeWidth: Math.max(1, Math.round(source.width * scale)),
            resizeHeight: Math.max(1, Math.round(source.height * scale)),
            resizeQuality: 'high'
          })
          return { value: bitmap, bytes: bitmap.width * bitmap.height * 4 }
        },
        4 * maxWidth * maxHeight
      )
      .then(redraw, () => {})
      .finally(() => this.loading.delete(key))
  }

  end(visible: Set<string>) {
    this.cache.setVisible(visible)
    this.cache.cancelHidden()
  }

  clear() {
    this.lastPaint.clear()
    this.cache.clear()
  }
}
