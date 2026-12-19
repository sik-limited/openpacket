export type ImpactGroup = {
  id: string
  pageIds: string[]
  overrides: { pageId: string; elementId: string }[]
}
export type ImpactSnapshot = {
  revision: number
  sequences: ImpactGroup[]
  submissions: { id: string; pageIds: string[] }[]
}
/** Read-only impact preview; stable element IDs allow an override to mask an edit. */
export function sourceImpact(
  snapshot: ImpactSnapshot,
  pageId: string,
  elementId: string,
  existingElementIds: string[]
) {
  const counts = new Map<string, number>()
  for (const id of existingElementIds) counts.set(id, (counts.get(id) ?? 0) + 1)
  const ambiguous = counts.get(elementId) !== 1
  const affected: string[] = [],
    masked: string[] = [],
    conflicts: string[] = []
  for (const slideGroup of snapshot.sequences) {
    if (!slideGroup.pageIds.includes(pageId)) continue
    const overrides = slideGroup.overrides.filter(
      (item) => item.pageId === pageId && item.elementId === elementId
    )
    if (ambiguous || overrides.length > 1) conflicts.push(slideGroup.id)
    else if (overrides.length === 1) masked.push(slideGroup.id)
    else affected.push(slideGroup.id)
  }
  return {
    revision: snapshot.revision,
    affected,
    masked,
    conflicts,
    unchangedSubmissions: snapshot.submissions
      .filter((item) => item.pageIds.includes(pageId))
      .map((item) => item.id)
  }
}
/** Explicit dependencies prevent broad guesses about which pages use a common value. */
export function commonValueImpact(
  snapshot: ImpactSnapshot,
  key: string,
  references: { pageId: string; elementId: string; key: string }[],
  elementIds: Record<string, string[]>
) {
  return references
    .filter((reference) => reference.key === key)
    .map((reference) => ({
      pageId: reference.pageId,
      elementId: reference.elementId,
      ...sourceImpact(snapshot, reference.pageId, reference.elementId, elementIds[reference.pageId] ?? [])
    }))
}
