import { createHash } from 'node:crypto'
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject
} from 'pdf-lib'

/**
 * Merge byte-identical streams and drop objects nothing points to.
 *
 * Each slide is printed as its own PDF, so every page carries its own copy of the same glyph
 * outlines (Chromium writes variable fonts such as Pretendard as one path stream per glyph),
 * logos and photos. Copying the pages into one document keeps all of those copies.
 */
export function dedupePdf(doc: PDFDocument) {
  const { context } = doc
  const lengthKey = PDFName.of('Length')
  // Streams get a direct Length when saved; the indirect Length numbers would be left behind.
  for (const [, object] of context.enumerateIndirectObjects())
    if (object instanceof PDFRawStream) object.dict.set(lengthKey, PDFNumber.of(object.contents.length))

  const replaced = new Map<string, PDFRef>()
  const canonical = (ref: PDFRef) => replaced.get(ref.tag) ?? ref
  const describe = (value: PDFObject | undefined): string => {
    if (value instanceof PDFRef) return canonical(value).tag
    if (value instanceof PDFDict)
      return '<<' + [...value.entries()].map(([key, item]) => key + ' ' + describe(item)).join(' ') + '>>'
    if (value instanceof PDFArray) return '[' + value.asArray().map(describe).join(' ') + ']'
    return String(value)
  }
  // Repeat so a stream that refers to a merged stream (an image and its soft mask) can merge too.
  for (let pass = 0; pass < 4; pass++) {
    const seen = new Map<string, PDFRef>()
    let merged = 0
    for (const [ref, object] of context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFRawStream) || replaced.has(ref.tag)) continue
      const key = createHash('sha256')
        .update(describe(object.dict))
        .update('\0')
        .update(object.contents)
        .digest('base64')
      const first = seen.get(key)
      if (first) {
        replaced.set(ref.tag, first)
        merged++
      } else seen.set(key, ref)
    }
    if (!merged) break
  }
  if (!replaced.size) return 0

  const rewrite = (value: PDFObject): PDFObject => {
    if (value instanceof PDFRef) return canonical(value)
    if (value instanceof PDFDict) {
      for (const [key, item] of value.entries()) {
        const next = rewrite(item)
        if (next !== item) value.set(key, next)
      }
    } else if (value instanceof PDFArray) {
      value.asArray().forEach((item, i) => {
        const next = rewrite(item)
        if (next !== item) value.set(i, next)
      })
    } else if (value instanceof PDFStream) rewrite(value.dict)
    return value
  }
  for (const [, object] of context.enumerateIndirectObjects()) rewrite(object)
  for (const key of ['Root', 'Info'] as const) {
    const ref = context.trailerInfo[key]
    if (ref instanceof PDFRef) context.trailerInfo[key] = canonical(ref)
  }

  // Keep only what the document can still reach.
  const reachable = new Set<string>()
  const visit = (value: PDFObject | undefined) => {
    if (value instanceof PDFRef) {
      if (reachable.has(value.tag)) return
      reachable.add(value.tag)
      visit(context.lookup(value))
    } else if (value instanceof PDFDict) for (const [, item] of value.entries()) visit(item)
    else if (value instanceof PDFArray) value.asArray().forEach(visit)
    else if (value instanceof PDFStream) visit(value.dict)
  }
  visit(context.trailerInfo.Root as PDFObject | undefined)
  visit(context.trailerInfo.Info as PDFObject | undefined)
  let removed = 0
  for (const [ref] of context.enumerateIndirectObjects())
    if (!reachable.has(ref.tag)) {
      context.delete(ref)
      removed++
    }
  return removed
}
