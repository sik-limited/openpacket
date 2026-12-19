import type { Card, Project, ProjectType } from './types.ts'

export type PageSize = { unit: 'px' | 'mm'; width: number; height: number }
type DocumentSize = Partial<Pick<Project, 'type' | 'pageSize'>>
type Page = Pick<Card, 'pageSize'>

const pixels = (width: number, height: number): PageSize => ({ unit: 'px', width, height })
const paper = (width: number, height: number): PageSize => ({ unit: 'mm', width, height })
export const pagePresets = {
  hd: pixels(1280, 720),
  'full-hd': pixels(1920, 1080),
  '4k': pixels(3840, 2160),
  '4:3': pixels(1024, 768),
  '16:10': pixels(1920, 1200),
  square: pixels(1080, 1080),
  '4:5': pixels(1080, 1350),
  '9:16': pixels(1080, 1920),
  a3: paper(297, 420),
  a4: paper(210, 297),
  a5: paper(148, 210),
  letter: paper(215.9, 279.4),
  tabloid: paper(279.4, 431.8)
}
export type Preset = keyof typeof pagePresets
export const presetIds = Object.keys(pagePresets) as [Preset, ...Preset[]]
export const scaleOptions = [0.5, 1, 1.5, 2, 3, 4] as const
export const defaultScale = 1.5
export const thumbnailMaxEdge = 480
const cssPixelsPerMm = 96 / 25.4
export const sizeLimits = { px: { min: 128, max: 4096, step: 1 }, mm: { min: 40, max: 1000, step: 0.1 } }

export function defaultPageSize(type: ProjectType = 'portfolio') {
  return type === 'resume' ? pagePresets.letter : pagePresets.hd
}
export function pageSizeOf(project?: DocumentSize, card?: Page): PageSize {
  return card?.pageSize ?? project?.pageSize ?? defaultPageSize(project?.type)
}
export function sameSize(a: PageSize, b: PageSize) {
  return a.width === b.width && a.height === b.height && a.unit === b.unit
}
export function rotateSize({ width, height, unit }: PageSize): PageSize {
  return { width: height, height: width, unit }
}
export function convertSize(size: PageSize, unit: PageSize['unit']): PageSize {
  if (size.unit === unit) return size
  const factor = unit === 'mm' ? 1 / cssPixelsPerMm : cssPixelsPerMm
  const { min, max, step } = sizeLimits[unit]
  const convert = (n: number) =>
    Math.min(max, Math.max(min, Number((Math.round((n * factor) / step) * step).toFixed(1))))
  return { unit, width: convert(size.width), height: convert(size.height) }
}
export function formatSize({ width, height, unit }: PageSize) {
  return width + ' × ' + height + ' ' + unit
}
export function getPageFormat(project?: DocumentSize, card?: Page) {
  const size = pageSizeOf(project, card)
  const factor = size.unit === 'mm' ? cssPixelsPerMm : 1
  return { width: Math.round(size.width * factor), height: Math.round(size.height * factor) }
}
export function pdfSize(project?: DocumentSize, card?: Page) {
  const size = pageSizeOf(project, card)
  const factor = size.unit === 'mm' ? 72 / 25.4 : 72 / 96
  const points = (value: number) => Number((value * factor).toFixed(8))
  return { width: points(size.width), height: points(size.height) }
}
export function exportSize(project: DocumentSize, card: Page | undefined, scale: number) {
  const { width, height } = getPageFormat(project, card)
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}
export function validExportSize(project: DocumentSize, card: Page | undefined, scale: number) {
  const { width, height } = exportSize(project, card, scale)
  return width > 0 && height > 0 && Math.max(width, height) <= 8192 && width * height <= 36_000_000
}
export type ImageQuality = 'web' | 'print'
/** Long edge of A4 or Letter at 300 dpi: an image page this size prints sharp at full page. */
export const printLongEdge = 3508
export const jpegQuality: Record<ImageQuality, number> = { web: 85, print: 96 }
/**
 * Pixel scale for an image export. Web keeps the default screen scale; print takes the smallest
 * scale at which every page's long edge reaches 300 dpi on a full A4 or Letter sheet, or the
 * largest scale every page allows if none does.
 */
export function qualityScale(project: DocumentSize, cards: (Page | undefined)[], quality: ImageQuality) {
  if (quality === 'web') return defaultScale
  const allowed = scaleOptions.filter((scale) => cards.every((card) => validExportSize(project, card, scale)))
  // The smallest page sets the scale, so every page reaches print resolution.
  const longEdge = Math.min(
    ...cards.map((card) => {
      const { width, height } = getPageFormat(project, card)
      return Math.max(width, height)
    })
  )
  return allowed.find((scale) => longEdge * scale >= printLongEdge) ?? allowed.at(-1) ?? defaultScale
}
export function thumbnailScale(project: DocumentSize = {}, card?: Page) {
  const { width, height } = getPageFormat(project, card)
  return Math.min(0.375, thumbnailMaxEdge / Math.max(width, height))
}
export function thumbnailSize(project: DocumentSize = {}, card?: Page) {
  return exportSize(project, card, thumbnailScale(project, card))
}
export function artboardSize(project?: DocumentSize, card?: Page) {
  const { width, height } = getPageFormat(project, card)
  const fit = Math.min(294 / width, (294 * 9) / 16 / height)
  return { width: width * fit, height: height * fit }
}
