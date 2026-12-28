import type { Project, SubmissionComposition } from '../../types'
import { m } from '#lib/paraglide/messages.js'

export type CompositionDraft = SubmissionComposition & { pageIds: string[] }

// Unedited compositions follow their source groups. A manually sorted selection
// keeps its exact order, including moves across group boundaries.
export function resolveComposition(project: Project, item: SubmissionComposition) {
  const groups = new Map(project.slideGroups.map((group) => [group.id, group]))
  const owner = new Map<string, string>()
  for (const id of item.groupIds) {
    const group = groups.get(id)
    if (!group) continue
    const ids = id === project.activeGroupId ? project.order : group.order
    for (const key of ids) if (!owner.has(key)) owner.set(key, id)
  }
  const order = item.pageIds ?? [...owner.keys()]
  // A drag can split one group into several visits. Preserve each change of
  // group in the same order as the rail, including ungrouped slides.
  const sections: { id?: string; order: string[] }[] = []
  for (const key of order) {
    const id = owner.get(key)
    const last = sections.at(-1)
    if (last && last.id === id) last.order.push(key)
    else sections.push({ id, order: [key] })
  }
  return { ...item, order, sections }
}

export type SubmissionRoute = ReturnType<typeof resolveComposition>

export function submissionRoutes(project: Project) {
  return (project.compositions ?? []).map((item) => resolveComposition(project, item))
}

export function compositionCopyName(name: string, existing: SubmissionComposition[]) {
  const used = new Set(existing.map((item) => item.name))
  const template = m.gallery_copy_of({ name: '' })
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '' : ' ' + i
    const base = name.slice(0, 140 - template.length - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
    const candidate = m.gallery_copy_of({ name: base }) + suffix
    if (!used.has(candidate)) return candidate
  }
}

export function toggleCompositionPages(
  project: Project,
  draft: CompositionDraft,
  ids: string[],
  groupId?: string
) {
  const selected = new Set(draft.pageIds)
  const remove = ids.every((id) => selected.has(id))
  const groups = new Map(project.slideGroups.map((g) => [g.id, g]))
  const groupIds = new Set(draft.groupIds)
  const pageIds = draft.pageIds.slice()
  for (const id of ids) {
    if (remove) {
      selected.delete(id)
      continue
    }
    if (selected.has(id)) continue
    const group =
      (groupId && groups.get(groupId)) ||
      project.slideGroups.find((g) => groupIds.has(g.id) && g.order.includes(id)) ||
      project.slideGroups.find((g) => g.order.includes(id))
    if (group) groupIds.add(group.id)
    // Reinstating a skipped page should put it back between its neighbours.
    const index = group?.order.indexOf(id) ?? -1
    const after = group?.order.slice(index + 1).find((key) => selected.has(key))
    const before = group?.order.slice(0, index).findLast((key) => selected.has(key))
    const at = after ? pageIds.indexOf(after) : before ? pageIds.indexOf(before) + 1 : pageIds.length
    pageIds.splice(at, 0, id)
    selected.add(id)
  }
  return {
    ...draft,
    pageIds: pageIds.filter((id) => selected.has(id)),
    groupIds: [...groupIds].filter((id) => groups.get(id)?.order.some((key) => selected.has(key)))
  }
}

// Project a saved composition onto a snapshot for export without activating a slide group.
export function compositionProject(project: Project, id?: string): Project {
  if (!id) return project
  const item = project.compositions?.find((item) => item.id === id)
  if (!item) throw Error(m.app_group_missing())
  const { sections, order } = resolveComposition(project, item)
  if (!order.length) throw Error(m.app_render_no_slides())
  const overrides: NonNullable<Project['defaultOverrides']> = {}
  for (const section of sections) {
    const source = section.id
      ? project.slideGroups.find((group) => group.id === section.id)?.overrides
      : project.defaultOverrides
    for (const pageId of section.order) {
      if (source?.[pageId]) overrides[pageId] = source[pageId]
    }
  }
  return { ...project, activeGroupId: undefined, order, defaultOverrides: overrides }
}
