import { defaultScale } from '../../../page-format.ts'
import { m } from '#lib/paraglide/messages.js'
export type PdfSetting = { scale: number; quality: number }

/** The settings a size budget tries, best quality first. */
export function pdfSettings(maxScale: number = defaultScale, quality = 96): PdfSetting[] {
  return [
    { scale: maxScale, quality },
    ...(quality > 85 ? [{ scale: maxScale, quality: 85 }] : []),
    ...[3, 2, 1.5, 1.25, 1, 0.75, 0.5]
      .filter((scale) => scale < maxScale)
      .map((scale) => ({
        scale,
        quality: scale >= 1.5 ? 85 : scale === 1.25 ? 75 : scale === 1 ? 65 : scale === 0.75 ? 55 : 45
      })),
    ...(maxScale === 0.5 ? [{ scale: 0.5, quality: 45 }] : [])
  ]
}

function result(limit: number, setting: PdfSetting, bytes: Uint8Array) {
  return {
    bytes,
    setting,
    size: bytes.byteLength,
    limit,
    overBy: Math.max(0, bytes.byteLength - limit),
    fits: bytes.byteLength <= limit
  }
}

/** Generate actual files at progressively smaller settings without removing pages. */
export async function fitPdf(
  limit: number,
  generate: (setting: PdfSetting) => Promise<Uint8Array>,
  maxScale: number = defaultScale,
  quality = 96
) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw Error(m.app_export_size_limit())
  const settings = pdfSettings(maxScale, quality)
  let bytes = new Uint8Array(),
    setting = settings[0]
  for (const candidate of settings) {
    setting = candidate
    bytes = new Uint8Array(await generate(candidate))
    if (bytes.byteLength <= limit) break
  }
  return result(limit, setting, bytes)
}

/**
 * Try full resolution first, then consecutive pairs. JPEG size can grow at a lower
 * resolution, so skipping unmeasured settings can discard the best file that fits.
 * Only retain one batch at a time, even when the entire deck exceeds the limit.
 */
export async function fitPdfBatched(
  limit: number,
  generateMany: (settings: PdfSetting[]) => Promise<Uint8Array[]>,
  maxScale: number = defaultScale,
  quality = 96
) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw Error(m.app_export_size_limit())
  const settings = pdfSettings(maxScale, quality)
  const full = settings.filter((setting) => setting.scale === maxScale).length
  for (let i = 0; i < settings.length;) {
    const batch = settings.slice(i, i + (i === 0 ? full : 2))
    const files = await generateMany(batch)
    if (files.length !== batch.length) throw Error(m.app_render_file_check_failed())
    for (const [k, bytes] of files.entries()) {
      if (bytes.byteLength <= limit || i + k === settings.length - 1) return result(limit, batch[k], bytes)
    }
    i += batch.length
  }
  throw Error(m.app_render_file_check_failed())
}
