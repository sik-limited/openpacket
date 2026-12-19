import { m } from '#lib/paraglide/messages.js'
import { resolveContent, type TextOverride } from './content.ts'
import { presentationContext, resolveTemplate, type CommonValue } from './template.ts'
import type { Project, Slide } from '../../types'

export type PresentationSettings = {
  overrides?: Record<string, TextOverride[]>
  values?: Record<string, CommonValue>
  coverPageId?: string
  numberCover?: boolean
}

/** Resolve a slide from one immutable project snapshot and the complete selected order. */
export function resolvePresentation(
  p: Project,
  pageId: string,
  source: Slide,
  settings: PresentationSettings = {}
) {
  const card = p.pages.find((item) => item.id === pageId)
  if (!card) throw Error(m.app_slide_missing())
  const applied = resolveContent(source.html, String(card.version), settings.overrides?.[pageId] ?? [])
  if (!applied.ok)
    throw Error(
      m.app_group_text_conflict({
        details: applied.conflicts.map((item) => `${item.elementId} (${item.reason})`).join(', ')
      })
    )
  const map = new Map(p.pages.map((page) => [page.id, page]))
  const pages = p.order.map((id) => {
    const item = map.get(id)
    if (!item) throw Error(m.app_group_slide_missing({ id }))
    return { id, title: item.title, cover: id === settings.coverPageId }
  })
  // Excluded library slides can still be inspected, but do not acquire a presentation page number.
  const context = p.order.includes(pageId)
    ? presentationContext(pages, pageId, settings.numberCover)
    : {
        pageNumber: '',
        totalPages: String(pages.filter((item) => settings.numberCover || !item.cover).length),
        contents: pages
          .filter((item) => !item.cover)
          .map((item, i) => ({ id: item.id, title: item.title, pageNumber: String(i + 1) }))
      }
  const overriddenElements = new Set((settings.overrides?.[pageId] ?? []).map((item) => item.elementId))
  const result = resolveTemplate(applied.html, settings.values ?? {}, context, overriddenElements)
  if (!result.ok)
    throw Error(
      m.app_group_template_conflict({
        details: result.issues.map((item) => `${item.key} (${item.reason})`).join(', ')
      })
    )
  return { ...source, html: result.html }
}

/** Use the active presentation and shared values from a versioned project snapshot. */
export function resolveActivePresentation(p: Project, pageId: string, source: Slide) {
  const slideGroup = p.slideGroups.find((item) => item.id === p.activeGroupId)
  return resolvePresentation(p, pageId, source, {
    overrides: slideGroup ? slideGroup.overrides : p.defaultOverrides,
    values: p.commonValues,
    coverPageId: p.coverPageId,
    numberCover: slideGroup ? slideGroup.numberCover : p.defaultNumberCover
  })
}
