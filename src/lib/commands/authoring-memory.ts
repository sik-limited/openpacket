import { z } from 'zod'

export const feedback = z.strictObject({
  key: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .describe('Stable topic, e.g. title-length. Reuse to revise a preference.'),
  text: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .describe('Reusable editorial preference from the user, never invented by the model.'),
  scope: z.enum(['project', 'page']).default('project')
})
export const memoryChange = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('remember'), feedback, pageId: z.string().min(1).max(100).optional() }),
  z.strictObject({ action: z.literal('forget'), id: z.string().uuid() }),
  z.strictObject({ action: z.literal('reset_learning') }),
  z.strictObject({ action: z.literal('enable'), enabled: z.boolean() })
])
export type Feedback = z.infer<typeof feedback>
export type MemoryChange = z.infer<typeof memoryChange>
export type Preference = { id: string; key: string; text: string; pageId?: string; confirmations: number }
export type Pattern = { feature: string; value: string; support: number; samples: number }
export type MemoryView = {
  version: number
  enabled: boolean
  feedback: Preference[]
  learned: Pattern[]
  observedPages: number
}
