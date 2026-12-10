import { m } from '#lib/paraglide/messages.js'
import type { Project, Slide } from '../../../types.ts'
import { sequenceState } from '../../../domains/sequences/group-order.ts'
import { resolveActivePresentation } from '../../../domains/sequences/presentation.ts'

const outputFields = ['title', 'html', 'css', 'js'] as const

type Edit = { card: Project['pages'][number]; old: Slide; next: Slide }
type PageImpact = {
  pageId: string
  status: 'affected' | 'unchanged' | 'conflict'
  changedFields: (typeof outputFields)[number][]
  reason?: string
  previousReason?: string
}

export function proposalImpact(
  project: Project,
  edits: Edit[],
  source: (version: number) => Slide,
  submissions: { id: string; pageIds: string[] }[]
) {
  const changes = new Map(
    edits
      .filter(({ old, next }) => JSON.stringify(old) !== JSON.stringify(next))
      .map((edit) => [edit.card.id, edit])
  )
  // Applying any source edit creates a fresh version. The preview must reproduce
  // stale text overrides without allocating a real version.
  const afterPages = project.pages.map((page, index) => {
    const edit = changes.get(page.id)
    return edit ? { ...page, title: edit.next.title, version: -(index + 1) } : page
  })
  const cards = new Map(project.pages.map((page) => [page.id, page]))
  const titlesChanged = [...changes.values()].some(({ old, next }) => old.title !== next.title)
  const sourceByVersion = new Map(edits.map(({ card, old }) => [card.version, old]))
  const groupIds = [null, ...project.slideGroups.map(({ id }) => id)]
  const seen = new Set<string>()

  function resolve(state: Project, pageId: string, slide: Slide) {
    try {
      return { slide: resolveActivePresentation(state, pageId, slide) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : m.app_review_resolution_error() }
    }
  }

  const presentations = groupIds.map((id) => {
    const { slideGroup, order } = sequenceState(project, id)
    const before = { ...project, activeGroupId: id ?? undefined, order }
    const after = { ...before, pages: afterPages }
    const pages = order.flatMap<PageImpact>((pageId) => {
      const edit = changes.get(pageId)
      if (!edit && !titlesChanged) return []
      const version = cards.get(pageId)!.version
      if (!sourceByVersion.has(version)) sourceByVersion.set(version, source(version))
      seen.add(pageId)
      const previous = resolve(before, pageId, sourceByVersion.get(version)!)
      const next = resolve(after, pageId, edit?.next ?? sourceByVersion.get(version)!)
      if (next.error) {
        if (!edit && previous.error === next.error) return []
        return [
          {
            pageId,
            status: 'conflict' as const,
            changedFields: [],
            reason: next.error,
            previousReason: previous.error
          }
        ]
      }
      const changedFields = outputFields.filter((field) => previous.slide?.[field] !== next.slide?.[field])
      if (!edit && !changedFields.length) return []
      return [
        {
          pageId,
          status: changedFields.length ? ('affected' as const) : ('unchanged' as const),
          changedFields,
          previousReason: previous.error
        }
      ]
    })
    return { id, name: slideGroup?.name ?? m.app_default_group(), pages }
  })
  return {
    presentations,
    unusedPageIds: [...changes.keys()].filter((id) => !seen.has(id)),
    unchangedSubmissions: submissions
      .filter(({ pageIds }) => pageIds.some((id) => changes.has(id)))
      .map(({ id }) => id)
  }
}
