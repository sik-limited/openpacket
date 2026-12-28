import { m } from '#lib/paraglide/messages.js'
import type { Project, Slide } from '../../../types'
import { resolveContent } from '../../../domains/sequences/content.ts'
import { resolveActivePresentation } from '../../../domains/sequences/presentation.ts'

export function sourceChangeImpact(
  project: Project,
  pageId: string,
  source: Slide,
  elementId: string,
  text: string,
  submissions: { id: string; pageIds: string[] }[]
) {
  const card = project.pages.find((page) => page.id === pageId)
  if (!card) throw Error(m.app_slide_missing())
  const edit = resolveContent(source.html, String(card.version), [
    { elementId, sourceVersion: String(card.version), text }
  ])
  const order = project.activeGroupId ? (project.baseOrder ?? []) : project.order
  const presentations = [
    { id: null as string | null, name: m.app_default_group(), order },
    ...project.slideGroups.map((slideGroup) => ({
      id: slideGroup.id as string | null,
      name: slideGroup.name,
      order: slideGroup.id === project.activeGroupId ? project.order : slideGroup.order
    }))
  ].filter((item) => item.order.includes(pageId))
  const results = presentations.map((item) => {
    if (!edit.ok)
      return {
        id: item.id,
        name: item.name,
        status: 'conflict' as const,
        reasons: edit.conflicts.map((conflict) => `${conflict.elementId}: ${conflict.reason}`)
      }
    try {
      const context = { ...project, order: item.order, activeGroupId: item.id ?? undefined }
      const before = resolveActivePresentation(context, pageId, source)
      const after = resolveActivePresentation(context, pageId, { ...source, html: edit.html })
      const changed = before.html !== after.html
      const defaultOverrides = (
        project as Project & { defaultOverrides?: Record<string, { elementId: string }[]> }
      ).defaultOverrides
      const slideGroup = project.slideGroups.find((slideGroup) => slideGroup.id === item.id) as
        | ((typeof project.slideGroups)[number] & { overrides?: Record<string, { elementId: string }[]> })
        | undefined
      const overrides = item.id ? slideGroup?.overrides?.[pageId] : defaultOverrides?.[pageId]
      const masked = overrides?.some((entry) => entry.elementId === elementId) ?? false
      return {
        id: item.id,
        name: item.name,
        status: changed ? ('affected' as const) : masked ? ('masked' as const) : ('unchanged' as const),
        reasons: [] as string[]
      }
    } catch (error) {
      return {
        id: item.id,
        name: item.name,
        status: 'conflict' as const,
        reasons: [error instanceof Error ? error.message : m.app_review_resolution_error()]
      }
    }
  })
  return {
    revision: project.revision,
    pageId,
    version: card.version,
    elementId,
    results,
    unchangedSubmissions: submissions.filter((item) => item.pageIds.includes(pageId)).map((item) => item.id)
  }
}
