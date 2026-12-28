export type Summary = {
  id: string
  sources: { pageId: string; version: string }[]
  sentences: { text: string; sources: { pageId: string; version: string; start: number; end: number }[] }[]
}
/** Only summaries that actually cite a changed page are invalidated. */
export function invalidatedSummaries(summaries: Summary[], changedPageIds: string[]) {
  const changed = new Set(changedPageIds)
  return summaries
    .filter((summary) => summary.sources.some((source) => changed.has(source.pageId)))
    .map((summary) => summary.id)
}
/** Reject late work and summaries with untraceable sentences. */
export function summaryIsCurrent(summary: Summary, versions: Record<string, string>) {
  return (
    summary.sources.length > 0 &&
    summary.sources.every((source) => versions[source.pageId] === source.version) &&
    summary.sentences.every(
      (sentence) =>
        sentence.sources.length > 0 &&
        sentence.sources.every(
          (source) =>
            versions[source.pageId] === source.version &&
            summary.sources.some((s) => s.pageId === source.pageId && s.version === source.version) &&
            source.start >= 0 &&
            source.end > source.start
        )
    )
  )
}
