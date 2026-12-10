import { m } from '#lib/paraglide/messages.js'
import { parseDocument, DomUtils } from 'htmlparser2'
import type { Project, Slide } from '../../../types'
import { resolveContent, type TextOverride } from '../../../domains/sequences/content.ts'
import { resolveActivePresentation } from '../../../domains/sequences/presentation.ts'

function hasKey(html: string, key: string) {
  const doc = parseDocument(html)
  return (
    DomUtils.findAll((node) => 'attribs' in node && node.attribs['data-common-key'] === key, doc.children)
      .length > 0
  )
}
export function commonChangeImpact(
  project: Project,
  key: string,
  value: string,
  readSource: (version: number) => Slide,
  submissions: { id: string; pageIds: string[] }[]
) {
  const entry = Object.hasOwn(project.commonValues ?? {}, key) ? project.commonValues?.[key] : undefined
  if (!entry) throw Error(m.app_review_shared_value_missing())
  const proposed = { ...project, commonValues: { ...project.commonValues, [key]: { ...entry, value } } }
  const presentations = [
    {
      id: null as string | null,
      name: m.app_default_group(),
      order: project.activeGroupId ? (project.baseOrder ?? []) : project.order
    },
    ...project.slideGroups.map((slideGroup) => ({
      id: slideGroup.id as string | null,
      name: slideGroup.name,
      order: slideGroup.id === project.activeGroupId ? project.order : slideGroup.order
    }))
  ]
  const cards = new Map(project.pages.map((page) => [page.id, page])),
    sources = new Map<string, Slide>()
  for (const card of project.pages) {
    const slide = readSource(card.version)
    if (hasKey(slide.html, key)) sources.set(card.id, slide)
  }
  const results = presentations.flatMap((item) =>
    item.order
      .filter((id) => sources.has(id))
      .map((pageId) => {
        const slide = sources.get(pageId)!,
          card = cards.get(pageId)!
        const context = { ...project, order: item.order, activeGroupId: item.id ?? undefined }
        const next = { ...proposed, order: item.order, activeGroupId: item.id ?? undefined }
        try {
          const slideGroup = project.slideGroups.find((s) => s.id === item.id) as
            | ((typeof project.slideGroups)[number] & { overrides?: Record<string, TextOverride[]> })
            | undefined
          const overrides = item.id ? slideGroup?.overrides?.[pageId] : project.defaultOverrides?.[pageId]
          const applied = resolveContent(slide.html, String(card.version), overrides ?? [])
          if (!applied.ok)
            throw Error(
              applied.conflicts.map((conflict) => `${conflict.elementId}: ${conflict.reason}`).join(', ')
            )
          const overridden = new Set((overrides ?? []).map((item) => item.elementId))
          const activeNodes = DomUtils.findAll(
            (node) =>
              'attribs' in node &&
              node.attribs['data-common-key'] === key &&
              !overridden.has(node.attribs['data-element-id']),
            parseDocument(applied.html).children
          )
          const before = resolveActivePresentation(context, pageId, slide),
            after = resolveActivePresentation(next, pageId, slide)
          return {
            id: item.id,
            name: item.name,
            pageId,
            status:
              before.html !== after.html
                ? ('affected' as const)
                : activeNodes.length === 0
                  ? ('masked' as const)
                  : ('unchanged' as const),
            reasons: [] as string[]
          }
        } catch (error) {
          return {
            id: item.id,
            name: item.name,
            pageId,
            status: 'conflict' as const,
            reasons: [error instanceof Error ? error.message : m.app_review_resolution_error()]
          }
        }
      })
  )
  return {
    revision: project.revision,
    key,
    results,
    unchangedSubmissions: submissions.filter((s) => s.pageIds.some((id) => sources.has(id))).map((s) => s.id)
  }
}
