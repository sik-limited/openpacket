import { z } from 'zod'

const selector = z.string().min(1)
const text = z.string()
const position = z.enum(['before', 'after', 'prepend', 'append']).optional()
const part = z.enum(['html', 'css', 'js']).optional()
const values = z.record(z.string(), z.string().nullable())
const classes = z.array(z.string().regex(/^\S+$/)).optional()

export const pageOperations = z
  .array(
    z.discriminatedUnion('op', [
      z.strictObject({ op: z.literal('set_text'), selector, text }),
      z.strictObject({ op: z.enum(['set_html', 'replace', 'wrap']), selector, html: text }),
      z.strictObject({ op: z.enum(['duplicate', 'unwrap', 'remove']), selector }),
      z.strictObject({ op: z.literal('insert'), selector, html: text, position }),
      z.strictObject({ op: z.literal('move'), selector, target: selector, position }),
      z.strictObject({ op: z.literal('set_attrs'), selector, attrs: values }),
      z.strictObject({ op: z.literal('set_style'), selector, style: values }),
      z.strictObject({ op: z.literal('set_class'), selector, add: classes, remove: classes }),
      z.strictObject({
        op: z.literal('edit'),
        selector: selector.optional(),
        part,
        find: text.min(1),
        replace: text,
        all: z.boolean().optional()
      }),
      z.strictObject({ op: z.enum(['append', 'set']), part, text }),
      z.strictObject({ op: z.literal('import'), document: text })
    ])
  )
  .min(1)
  .max(100)
