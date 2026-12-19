import { workspaceLocal } from './workspace.ts'
import { pageSizeOf, sameSize, defaultPageSize } from '../page-format'
import { createHash } from 'node:crypto'
import { DomUtils, parseDocument } from 'htmlparser2'
import type { Project } from '../types'
import { source } from './db'

// Versions are immutable. Retain only slot names, never the HTML or decoded assets.
const previewMarkers = workspaceLocal(() => new Map<number, { slots: Set<string>; keys: string[] }>())
function markers(version: number) {
  const dependencies = previewMarkers()
  const cached = dependencies.get(version)
  if (cached) return cached
  const { html } = source(version)
  const slots = new Set<string>(),
    keys: string[] = []
  if (/data-(?:template|common-key)/i.test(html)) {
    const doc = parseDocument(html)
    for (const node of DomUtils.findAll(
      (n) => 'data-template' in n.attribs || 'data-common-key' in n.attribs,
      doc.children
    )) {
      const attrs = node.attribs
      if ('data-template' in attrs) slots.add(attrs['data-template'])
      if ('data-common-key' in attrs) keys.push(attrs['data-common-key'])
    }
  }
  if (dependencies.size >= 10000) dependencies.delete(dependencies.keys().next().value!)
  const result = { slots, keys }
  dependencies.set(version, result)
  return result
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url')
}

// Sent only to the editor. Neither SQLite snapshots nor MCP carry preview state.
export function editorProject(p: Project): Project {
  const group = p.slideGroups.find((g) => g.id === p.activeGroupId)
  const overrides = group ? group.overrides : p.defaultOverrides
  const numberCover = group ? group.numberCover : p.defaultNumberCover
  const numbered = p.order.filter((id) => numberCover || id !== p.coverPageId)
  const numbers = new Map(numbered.map((id, i) => [id, i + 1]))
  let contents: string | undefined
  const pages = p.pages.map((card) => {
    const { slots, keys } = markers(card.version)
    const size = pageSizeOf(p, card)
    if (
      sameSize(size, defaultPageSize(p.type)) &&
      !slots.size &&
      !keys.length &&
      !overrides?.[card.id]?.length
    )
      return card
    if (slots.has('contents') && !contents) {
      const titles = new Map(p.pages.map((c) => [c.id, c.title]))
      contents = digest(
        p.order.filter((id) => id !== p.coverPageId).map((id) => [numbers.get(id), titles.get(id)])
      )
    }
    const previewKey = digest([
      size,
      overrides?.[card.id],
      slots.has('page-number') && numbers.get(card.id),
      slots.has('total-pages') && numbered.length,
      slots.has('contents') && [contents, !!numberCover && numbers.has(card.id)],
      keys.map((key) => p.commonValues?.[key])
    ])
    return { ...card, previewKey }
  })
  return { ...p, pages }
}
