import { z } from 'zod'
const label = z.string().trim().min(1).max(1000)
const context = z.string().trim().max(1000).optional()
export const claimCheckSchema = z.strictObject({
  claims: z
    .array(
      z.strictObject({
        id: label,
        caseId: label,
        pageId: label,
        original: z.string().trim().min(1).max(10000),
        metric: label,
        target: context,
        period: context,
        baseline: context,
        value: z.number().finite(),
        unit: z.string().trim().max(1000)
      })
    )
    .min(2)
    .max(100)
})
