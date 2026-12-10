import type { Project } from '../../../types.ts'
import type { Evidence } from '../../../domains/knowledge/evidence.ts'

export function pageQuote(text: string, { start, end }: { start: number; end: number }) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > text.length
  )
    return undefined
  const quote = text.slice(start, end)
  return quote.trim() ? quote : undefined
}

// Historical public reads honor current withdrawals of both pages and evidence.
export function publicEvidenceBoundary(snapshot: Project, current: Project) {
  const allowedPages = new Set(
    current.pages.filter((page) => page.visibility === 'public' && !page.archived).map((page) => page.id)
  )
  const pages = new Set(
    snapshot.pages
      .filter((page) => allowedPages.has(page.id) && page.visibility === 'public' && !page.archived)
      .map((page) => page.id)
  )
  const currentEvidence = new Map(current.evidence?.map((item) => [item.id, item]))
  return {
    pages,
    allows(item: Evidence) {
      if (!pages.has(item.source.pageId) || item.visibility !== 'public') return false
      const live = currentEvidence.get(item.id)
      return (
        live?.visibility === 'public' &&
        (live === item ||
          (JSON.stringify(live.source) === JSON.stringify(item.source) &&
            live.claim === item.claim &&
            live.kind === item.kind &&
            JSON.stringify(live.outcome) === JSON.stringify(item.outcome)))
      )
    }
  }
}
