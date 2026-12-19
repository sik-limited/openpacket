import { m } from '#lib/paraglide/messages.js'
import { parseDocument, DomUtils } from 'htmlparser2'

export type PresentationPage = { id: string; title: string; cover?: boolean }
export type CommonValue = {
  value: string
  version: string
  caseId?: string
  period?: string
  kind?: 'contact' | 'link' | 'name' | 'metric'
}
/** Compute numbering once from the complete presentation, including for single-page exports. */
export function presentationContext(pages: PresentationPage[], pageId: string, numberCover = false) {
  const seen = new Set<string>()
  const contents: { id: string; title: string; pageNumber: string }[] = []
  let total = 0
  let pageNumber = ''
  for (const page of pages) {
    if (seen.has(page.id)) throw new Error(m.app_group_duplicate_slide())
    seen.add(page.id)
    if (!numberCover && page.cover) continue
    const number = String(++total)
    if (page.id === pageId) pageNumber = number
    if (!page.cover) contents.push({ id: page.id, title: page.title, pageNumber: number })
  }
  if (!seen.has(pageId)) throw new Error(m.app_slide_not_in_group())
  return { pageNumber, totalPages: String(total), contents }
}
const escapeText = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
/** Replace only text inside explicit markers; never inspect or rewrite script content. */
export function resolveTemplate(
  html: string,
  values: Record<string, CommonValue>,
  context: ReturnType<typeof presentationContext>,
  overriddenElements: ReadonlySet<string> = new Set()
) {
  if (!/data-(?:common-key|template)/i.test(html)) return { ok: true as const, html, issues: [] }
  const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true })
  const nodes = DomUtils.findAll(
    (node) => 'attribs' in node && ('data-common-key' in node.attribs || 'data-template' in node.attribs),
    doc.children
  )
  const issues: { key: string; reason: 'missing' | 'invalid' | 'unsupported' | 'overlap' }[] = []
  const edits: { start: number; end: number; value: string; key: string }[] = []
  for (const node of nodes) {
    const commonKey = node.attribs['data-common-key'],
      slot = node.attribs['data-template']
    // A presentation-specific replacement on this same element takes precedence over its shared value.
    if (commonKey != null && overriddenElements.has(node.attribs['data-element-id'])) continue
    const key = commonKey ?? slot
    if (commonKey != null && slot != null) {
      issues.push({ key, reason: 'invalid' })
      continue
    }
    let value: string | undefined
    if (commonKey != null) {
      const entry = Object.hasOwn(values, commonKey) ? values[commonKey] : undefined
      if (!entry || typeof entry.value !== 'string' || !entry.version) {
        issues.push({ key, reason: 'missing' })
        continue
      }
      if (entry.kind === 'metric' && (!entry.caseId || !entry.period)) {
        issues.push({ key, reason: 'invalid' })
        continue
      }
      value = entry.value
    } else if (slot === 'page-number') value = context.pageNumber
    else if (slot === 'total-pages') value = context.totalPages
    else if (slot === 'contents')
      value = context.contents.map((item) => `${item.pageNumber}. ${item.title}`).join('\n')
    else {
      issues.push({ key, reason: 'invalid' })
      continue
    }
    let ancestor = node.parent,
      unsafe = false
    while (ancestor) {
      if (
        'name' in ancestor &&
        ['script', 'style', 'textarea', 'title'].includes(ancestor.name.toLowerCase())
      )
        unsafe = true
      ancestor = ancestor.parent
    }
    if (
      unsafe ||
      ['script', 'style', 'textarea', 'title'].includes(node.name.toLowerCase()) ||
      node.startIndex == null ||
      node.endIndex == null
    ) {
      issues.push({ key, reason: 'unsupported' })
      continue
    }
    let quote = '',
      start = -1
    for (let i = node.startIndex; i <= node.endIndex; i++) {
      const c = html[i]
      if (quote) {
        if (c === quote) quote = ''
      } else if (c === '"' || c === "'") quote = c
      else if (c === '>') {
        start = i + 1
        break
      }
    }
    const end = html.lastIndexOf('</', node.endIndex)
    if (start < 0 || end < start || end > node.endIndex) {
      issues.push({ key, reason: 'unsupported' })
      continue
    }
    edits.push({ start, end, value: escapeText(value), key })
  }
  edits.sort((a, b) => a.start - b.start)
  for (let i = 1; i < edits.length; i++)
    if (edits[i].start < edits[i - 1].end) issues.push({ key: edits[i].key, reason: 'overlap' })
  if (issues.length) return { ok: false as const, html, issues }
  let result = html
  for (const edit of edits.reverse())
    result = result.slice(0, edit.start) + edit.value + result.slice(edit.end)
  return { ok: true as const, html: result, issues: [] }
}
