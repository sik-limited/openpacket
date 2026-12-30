import type { Page } from 'playwright'

/**
 * Image handling for vector PDFs, which keep every image the slide shows.
 *
 * PDF has no WebP. Chromium's PDF writer passes JPEG through as-is and stores every other image
 * as lossless pixels, so an opaque PNG or WebP photo ends up larger in the PDF than on disk.
 * Before printing, each image is resized to what its largest appearance on the slide needs at
 * the target resolution, and opaque images are stored as JPEG. Images with transparency stay
 * lossless. Everything written is plain JPEG or PNG, so the PDF opens in any reader or RIP.
 */
export type ImageOptions = { ppi: number; quality: number }
export const vectorImageOptions = {
  // Print keeps 300 ppi across a full A4 sheet; web is half that.
  print: { ppi: 300, quality: 92 },
  web: { ppi: 150, quality: 80 }
} satisfies Record<string, ImageOptions>
type Asset = { mime: string; bytes: Uint8Array }
type Need = { url: string; width: number; height: number; cover: boolean; crisp: boolean }
export type ImageCache = Map<string, Promise<Asset | undefined>>

// Only resize when the image has 1.5× more pixels than needed, as Acrobat's print presets do.
const resizeAbove = 1.5
// A long edge of A4, for slides sized in pixels: a slide fills the sheet when printed.
const sheetInches = 297 / 25.4

/** Runs in the slide frame: the largest size each asset is shown at, in CSS pixels. */
function measure(prefix: string): Need[] {
  const needs: Need[] = []
  const box = (element: Element) => element.getBoundingClientRect()
  // Pixel art drawn with hard edges would blur if resampled first.
  const crisp = (element: Element) => /pixelated|crisp-edges/.test(getComputedStyle(element).imageRendering)
  for (const image of document.images) {
    const url = image.currentSrc || image.src
    if (!url.startsWith(prefix) || !image.naturalWidth) continue
    const { width, height } = box(image)
    if (!width || !height) continue
    const fit = getComputedStyle(image).objectFit
    if (fit === 'fill') needs.push({ url, width, height, cover: false, crisp: crisp(image) })
    else {
      // Scale the image's own size the way object-fit does.
      const nw = image.naturalWidth,
        nh = image.naturalHeight
      const scale =
        fit === 'cover'
          ? Math.max(width / nw, height / nh)
          : fit === 'none'
            ? 1
            : Math.min(width / nw, height / nh, fit === 'scale-down' ? 1 : Infinity)
      needs.push({ url, width: nw * scale, height: nh * scale, cover: false, crisp: crisp(image) })
    }
  }
  for (const element of document.querySelectorAll('*')) {
    const style = getComputedStyle(element)
    for (const target of [style.backgroundImage, style.borderImageSource, style.maskImage]) {
      if (!target || target === 'none') continue
      for (const match of target.matchAll(/url\("?([^")]+)"?\)/g)) {
        if (!match[1].startsWith(prefix)) continue
        const { width, height } = box(element)
        // Size, tiling and position are not modelled: assume it covers the box, which needs
        // at least as many pixels as any other layout.
        if (width && height) needs.push({ url: match[1], width, height, cover: true, crisp: crisp(element) })
      }
    }
  }
  return needs
}

/** Runs in the top page, which shares the assets' origin: resize and re-encode one image. */
async function encode({
  url,
  width,
  height,
  quality
}: {
  url: string
  width: number
  height: number
  quality: number
}) {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob())
  const canvas = new OffscreenCanvas(width || bitmap.width, height || bitmap.height)
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
  let opaque = true
  for (let i = 3; i < pixels.length; i += 4)
    if (pixels[i] !== 255) {
      opaque = false
      break
    }
  bitmap.close()
  const blob = await canvas.convertToBlob(opaque ? { type: 'image/jpeg', quality } : { type: 'image/png' })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { mime: blob.type, base64: btoa(binary) }
}

function imageSize(bytes: Uint8Array, mime: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (mime === 'image/png' && bytes.length > 24)
    return { width: view.getUint32(16), height: view.getUint32(20) }
  if (mime === 'image/jpeg')
    for (let i = 2; i + 9 < bytes.length;) {
      const marker = bytes[i + 1]
      if (bytes[i] !== 0xff) break
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) }
      i += 2 + view.getUint16(i + 2)
    }
  if (mime === 'image/webp' && bytes.length > 30) {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16))
    if (chunk === 'VP8X')
      return {
        width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
        height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      }
    if (chunk === 'VP8L') {
      const bits = view.getUint32(21, true)
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
    }
    if (chunk === 'VP8 ')
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  }
  return undefined
}

/**
 * Replace the slide's assets with print-ready versions. Returns true when any asset changed,
 * in which case the caller loads the slide again before printing.
 */
export async function optimizeImages(
  page: Page,
  assets: Map<string, Asset>,
  options: ImageOptions,
  cache: ImageCache,
  slide: { longEdge: number; longEdgeInches?: number },
  origin: string
) {
  const prefix = origin + '/asset/'
  const needs = await page.frames()[1].evaluate(measure, prefix)
  // Device pixels per CSS pixel at the target resolution.
  const density = (options.ppi * (slide.longEdgeInches ?? sheetInches)) / slide.longEdge
  const byUrl = new Map<string, Need[]>()
  for (const need of needs) byUrl.set(need.url, [...(byUrl.get(need.url) ?? []), need])
  let changed = false
  for (const [url, list] of byUrl) {
    const hash = url.slice(prefix.length)
    const asset = assets.get(hash)
    if (!asset || !/^image\/(?:png|jpeg|webp)$/.test(asset.mime)) continue
    // Pixel art drawn with hard edges keeps every pixel: it may change format, never size.
    const crisp = list.some((need) => need.crisp)
    const natural = imageSize(asset.bytes, asset.mime)
    // Pixels needed: the largest appearance, at the target resolution, never above the original.
    let width = 0,
      height = 0
    for (const need of list) {
      if (need.cover && natural) {
        const scale = Math.max(need.width / natural.width, need.height / natural.height)
        width = Math.max(width, natural.width * scale * density)
        height = Math.max(height, natural.height * scale * density)
      } else {
        width = Math.max(width, need.width * density)
        height = Math.max(height, need.height * density)
      }
    }
    const shrink =
      !crisp && natural && natural.width > width * resizeAbove && natural.height > height * resizeAbove
        ? Math.max(width / natural.width, height / natural.height)
        : 1
    // A JPEG at its size already passes into the PDF unchanged.
    if (shrink === 1 && asset.mime === 'image/jpeg') continue
    const target = natural
      ? {
          width: Math.max(1, Math.round(natural.width * shrink)),
          height: Math.max(1, Math.round(natural.height * shrink))
        }
      : { width: 0, height: 0 }
    const key = [hash, target.width, target.height, options.quality].join(':')
    let pending = cache.get(key)
    if (!pending) {
      pending = page
        .evaluate(encode, { url, ...target, quality: options.quality / 100 })
        .then(({ mime, base64 }) => {
          const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
          // Keep the original unless the new file is clearly smaller; a lossless image at its
          // own size gains nothing from being written again.
          if (bytes.length > asset.bytes.length * 0.9) return undefined
          return { mime, bytes }
        })
        .catch(() => undefined)
      // Bound retained resized assets on decks with many distinct photos.
      if (cache.size >= 32) cache.delete(cache.keys().next().value!)
      cache.set(key, pending)
    }
    const optimized = await pending
    if (optimized) {
      assets.set(hash, optimized)
      changed = true
    }
  }
  return changed
}
