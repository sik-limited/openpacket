import { z } from 'zod'
const id = z.string().min(1).max(100),
  version = z.string().regex(/^[1-9][0-9]*$/)
const source = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('page'),
    pageId: id,
    version,
    start: z.number().int().nonnegative(),
    end: z.number().int().positive()
  }),
  z.strictObject({
    kind: z.literal('file'),
    pageId: id,
    version,
    path: z.string().min(1).max(4096)
  }),
  z.strictObject({
    kind: z.literal('url'),
    pageId: id,
    version,
    url: z.string().min(1).max(4096)
  })
])
export const evidenceSchema = z.strictObject({
  projectId: id,
  expectedRevision: z.number().int().positive(),
  pageId: id,
  urlChecks: z
    .array(z.strictObject({ id, available: z.boolean() }))
    .max(500)
    .optional(),
  items: z
    .array(
      z.strictObject({
        id,
        claim: z.string().max(16000),
        kind: z.enum(['case', 'role', 'technology', 'outcome', 'decision']),
        visibility: z.enum(['public', 'internal', 'review']).optional(),
        outcome: z
          .strictObject({
            caseId: z.string().trim().min(1).max(1000),
            metric: z.string().trim().min(1).max(1000),
            target: z.string().trim().max(1000).optional(),
            period: z.string().trim().max(1000).optional(),
            baseline: z.string().trim().max(1000).optional(),
            value: z.number().finite(),
            unit: z.string().trim().max(1000)
          })
          .optional(),
        source
      })
    )
    .max(500)
})

export { id }
