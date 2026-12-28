import { z } from 'zod'
import { id } from './evidence.ts'

export const authoredRequirements = z
  .array(
    z.strictObject({
      id,
      text: z.string().trim().min(1).max(4000),
      kind: z.enum(['required', 'preferred', 'responsibility'])
    })
  )
  .min(1)
  .max(1000)
  .refine(
    (requirements) => new Set(requirements.map(({ id }) => id)).size === requirements.length,
    'Requirement IDs must be unique'
  )
