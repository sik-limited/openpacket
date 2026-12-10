import { m } from '#lib/paraglide/messages.js'
export type ArchiveProject = {
  order: string[]
  baseOrder?: string[]
  activeGroupId?: string
  slideGroups: { id: string; name: string; order: string[] }[]
}
/** References are informational: archiving never rewrites an order. */
export function archiveImpact(project: ArchiveProject, pageId: string) {
  const base = project.baseOrder ?? (!project.activeGroupId ? project.order : [])
  return [
    ...(base.includes(pageId) ? [{ id: null, name: m.app_default_group() }] : []),
    ...project.slideGroups
      .filter((slideGroup) => slideGroup.order.includes(pageId))
      .map(({ id, name }) => ({ id, name }))
  ]
}
export function visiblePages<T extends { archived?: boolean }>(pages: T[], includeArchived = false): T[] {
  return includeArchived ? pages : pages.filter((page) => !page.archived)
}
