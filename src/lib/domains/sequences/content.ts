import { parseDocument, DomUtils } from 'htmlparser2'

export type TextOverride = { elementId: string; sourceVersion: string; text: string }
export type ContentConflict = {
  elementId: string
  reason: 'stale' | 'missing' | 'ambiguous' | 'unsupported' | 'overlap'
}
const escapeText = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
/** Apply all or none, using explicit data-element-id identities and preserving untouched source. */
export function resolveContent(html: string, version: string, overrides: TextOverride[]) {
  if (!overrides.length) return { ok: true as const, html, conflicts: [] }
  const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true })
  const elements = DomUtils.findAll(
    (node) => 'attribs' in node && typeof node.attribs['data-element-id'] === 'string',
    doc.children
  )
  const conflicts: ContentConflict[] = []
  const edits: { start: number; end: number; text: string; elementId: string }[] = []
  const seen = new Set<string>()
  for (const override of overrides) {
    if (seen.has(override.elementId)) {
      conflicts.push({ elementId: override.elementId, reason: 'ambiguous' })
      continue
    }
    seen.add(override.elementId)
    if (override.sourceVersion !== version) {
      conflicts.push({ elementId: override.elementId, reason: 'stale' })
      continue
    }
    const matches = elements.filter((el) => el.attribs['data-element-id'] === override.elementId)
    if (matches.length !== 1) {
      conflicts.push({ elementId: override.elementId, reason: matches.length ? 'ambiguous' : 'missing' })
      continue
    }
    const el = matches[0]
    if (
      el.startIndex == null ||
      el.endIndex == null ||
      ['script', 'style', 'textarea', 'title'].includes(el.name.toLowerCase())
    ) {
      conflicts.push({ elementId: override.elementId, reason: 'unsupported' })
      continue
    }
    let quote = '',
      start = -1
    for (let i = el.startIndex; i <= el.endIndex; i++) {
      const c = html[i]
      if (quote) {
        if (c === quote) quote = ''
      } else if (c === '"' || c === "'") quote = c
      else if (c === '>') {
        start = i + 1
        break
      }
    }
    const close = html.lastIndexOf('</', el.endIndex)
    if (start < 0 || close < start || close > el.endIndex) {
      conflicts.push({ elementId: override.elementId, reason: 'unsupported' })
      continue
    }
    edits.push({ start, end: close, text: escapeText(override.text), elementId: override.elementId })
  }
  edits.sort((a, b) => a.start - b.start)
  for (let i = 1; i < edits.length; i++)
    if (edits[i].start < edits[i - 1].end)
      conflicts.push({ elementId: edits[i].elementId, reason: 'overlap' })
  if (conflicts.length) return { ok: false as const, html, conflicts }
  let result = html
  for (const edit of edits.reverse())
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
  return { ok: true as const, html: result, conflicts: [] }
}
export function removeOverride(overrides: TextOverride[], elementId: string) {
  return overrides.filter((item) => item.elementId !== elementId)
}
