import { pageSizeOf, sameSize } from '../../page-format'
import type { Project } from '../../types'

export function changeSummary(before: Project | undefined, after: Project) {
  const pages = new Map(before?.pages.map((page) => [page.id, page]))
  const changedPageIds: string[] = []
  for (const page of after.pages) {
    const previous = pages.get(page.id)
    if (
      JSON.stringify(previous) !== JSON.stringify(page) ||
      !sameSize(pageSizeOf(before, previous), pageSizeOf(after, page))
    )
      changedPageIds.push(page.id)
    pages.delete(page.id)
  }
  const changedFields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after)])].filter(
    (field) =>
      field !== 'updated' &&
      field !== 'revision' &&
      JSON.stringify(before?.[field as keyof Project]) !== JSON.stringify(after[field as keyof Project])
  )
  return { changedFields, changedPageIds, removedPageIds: [...pages.keys()] }
}
