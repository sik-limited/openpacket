import { z } from 'zod'
import { pagePresets, presetIds, sizeLimits, scaleOptions } from '../page-format.ts'

const px = z.int().min(sizeLimits.px.min).max(sizeLimits.px.max)
const mm = z.number().min(sizeLimits.mm.min).max(sizeLimits.mm.max).multipleOf(sizeLimits.mm.step)
export const pageSizeSchema = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('px'), width: px, height: px }),
  z.strictObject({ unit: z.literal('mm'), width: mm, height: mm })
])
export const sizeInput = z.union([z.enum(presetIds), pageSizeSchema])
export const scaleSchema = z.literal(scaleOptions)
export function resolveSize(input: z.infer<typeof sizeInput>) {
  return typeof input === 'string' ? pagePresets[input] : input
}
