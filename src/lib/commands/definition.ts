import { z } from 'zod'

export function defineCommand<T extends z.ZodRawShape>(
  description: string,
  shape: T,
  mutate = false,
  privileged = false
) {
  return { description, schema: z.strictObject(shape), mutate, privileged }
}
