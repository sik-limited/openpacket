import { createHash } from 'node:crypto'
import type { Project, Slide } from '../../../types'
import type { MatchEvidence, Requirement } from '../../../domains/matching/recommend.ts'
import { extractRequirements } from '../../../domains/matching/recommend.ts'
import { redactLocalPaths } from '../../../domains/knowledge/redact.ts'
import { pageText } from '../../../karma/page-document'
import { pageQuote, publicEvidenceBoundary } from '../knowledge/evidence-source'
export type EvidenceLink = { requirementId: string; evidenceId: string }
export type VerifiedEvidence = MatchEvidence & {
  id: string
  version: string
  location: { start: number; end: number }
}
export function jobHash(job: string, authored?: Requirement[]) {
  const key = authored
    ? JSON.stringify([
        job,
        authored.map(({ id, kind, text }) => [id, kind, text]).sort((a, b) => a[0].localeCompare(b[0]))
      ])
    : job
  return createHash('sha256').update(key).digest('hex')
}
/** Only page source ranges can supply a verified original quote; unverified files/URLs stay insufficient. */
export function verifiedLinks(
  project: Project,
  job: string,
  readSource: (version: number) => Slide,
  authored?: Requirement[],
  current = project
): VerifiedEvidence[] {
  const links = project.requirementEvidence?.[jobHash(job, authored)] ?? [],
    reqs = new Set((authored ?? extractRequirements(job)).map((r) => r.id)),
    pages = new Map(project.pages.map((p) => [p.id, p])),
    items = new Map((project.evidence ?? []).map((e) => [e.id, e]))
  const boundary = publicEvidenceBoundary(project, current)
  const bodies = new Map<number, string>()
  return links.flatMap((link) => {
    const item = items.get(link.evidenceId),
      page = item && pages.get(item.source.pageId)
    if (
      !reqs.has(link.requirementId) ||
      !item ||
      !page ||
      !boundary.allows(item) ||
      item.source.kind !== 'page' ||
      item.source.version !== String(page.version)
    )
      return []
    if (!bodies.has(page.version)) bodies.set(page.version, pageText(readSource(page.version).html) ?? '')
    const original = pageQuote(bodies.get(page.version)!, item.source)
    if (!original) return []
    const quote = redactLocalPaths(original)
    if (!quote.trim()) return []
    return [
      {
        id: item.id,
        requirementId: link.requirementId,
        pageId: page.id,
        version: item.source.version,
        location: { start: item.source.start, end: item.source.end },
        quote,
        kind: item.kind,
        outcomeKey:
          item.kind === 'outcome'
            ? quote.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
            : undefined,
        visibility: 'public' as const,
        pageVisibility: 'public' as const
      }
    ]
  })
}
