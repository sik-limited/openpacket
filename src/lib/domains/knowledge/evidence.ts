import { redactLocalPaths } from './redact.ts'
/** A source location always identifies the exact page version used for a claim. */
export type Visibility = 'public' | 'internal' | 'review'
export type EvidenceSource =
  | { kind: 'page'; pageId: string; version: string; start: number; end: number }
  | { kind: 'file'; pageId: string; version: string; path: string; checkedAt?: string; available?: boolean }
  | { kind: 'url'; pageId: string; version: string; url: string; checkedAt?: string; available?: boolean }
export type Evidence = {
  id: string
  claim: string
  kind: 'case' | 'role' | 'technology' | 'outcome' | 'decision'
  source: EvidenceSource
  visibility?: Visibility
  outcome?: {
    caseId: string
    metric: string
    target?: string
    period?: string
    baseline?: string
    value: number
    unit: string
  }
}

/** Missing classifications are never treated as permission to publish. */
export function visibility(value?: Visibility): Visibility {
  return value ?? 'review'
}

export function validatePublicSelection(pages: { id: string; visibility?: Visibility }[]) {
  const blocked = pages
    .filter((page) => visibility(page.visibility) !== 'public')
    .map((page) => ({ id: page.id, visibility: visibility(page.visibility) }))
  return blocked.length ? { ok: false as const, blocked } : { ok: true as const, blocked: [] }
}

/** Deliberately return an allowlisted representation, never raw file paths or URLs. */
export function publicEvidence(items: Evidence[], pages: { id: string; visibility?: Visibility }[]) {
  const publicPages = new Set(
    pages.filter((page) => visibility(page.visibility) === 'public').map((page) => page.id)
  )
  return items
    .filter((item) => visibility(item.visibility) === 'public' && publicPages.has(item.source.pageId))
    .map((item) => ({
      id: item.id,
      claim: redactLocalPaths(item.claim),
      kind: item.kind,
      pageId: item.source.pageId,
      version: item.source.version,
      location: item.source.kind === 'page' ? { start: item.source.start, end: item.source.end } : undefined,
      sourceKind: item.source.kind,
      checkedAt: item.source.kind === 'page' ? undefined : item.source.checkedAt
    }))
}
