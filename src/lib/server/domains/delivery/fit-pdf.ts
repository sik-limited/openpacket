import { defaultScale } from '../../../page-format.ts'
import { m } from '#lib/paraglide/messages.js'
export type PdfSetting = { scale: number; quality: number }
/** Generate actual files at progressively smaller settings without removing pages. */
export async function fitPdf(
  limit: number,
  generate: (setting: PdfSetting) => Promise<Uint8Array>,
  maxScale: number = defaultScale
) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw Error(m.app_export_size_limit())
  const settings: PdfSetting[] = [
    { scale: maxScale, quality: 96 },
    { scale: maxScale, quality: 85 },
    ...[3, 2, 1.5, 1.25, 1, 0.75, 0.5]
      .filter((scale) => scale < maxScale)
      .map((scale) => ({
        scale,
        quality: scale >= 1.5 ? 85 : scale === 1.25 ? 75 : scale === 1 ? 65 : scale === 0.75 ? 55 : 45
      })),
    ...(maxScale === 0.5 ? [{ scale: 0.5, quality: 45 }] : [])
  ]
  let bytes = new Uint8Array(),
    setting = settings[0]
  for (const candidate of settings) {
    setting = candidate
    bytes = new Uint8Array(await generate(candidate))
    if (bytes.byteLength <= limit) break
  }
  return {
    bytes,
    setting,
    size: bytes.byteLength,
    limit,
    overBy: Math.max(0, bytes.byteLength - limit),
    fits: bytes.byteLength <= limit
  }
}
