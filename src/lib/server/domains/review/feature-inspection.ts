import type { Profile } from '../../../tools'
import { m } from '#lib/paraglide/messages.js'
import { card, db, source } from '../../db'
import { applyPageDocumentOperations, createPageSource, pageText } from '#lib/karma/page-document.ts'
import type { Claim } from '#lib/domains/review/consistency.ts'
import { sourceChangeImpact } from './source-impact'
import { commonChangeImpact } from './common-impact'
import { readRevision } from '../knowledge/revision-read'
import { pageQuote, publicEvidenceBoundary } from '../knowledge/evidence-source'
import { checkMetricEvidence, type MetricFailure } from '../knowledge/metric-evidence'
import { redactLocalPaths } from '../../../domains/knowledge/redact'
import { Conflict } from '../../commands/errors'
import { prepareProposalEdit } from './proposal-commands'
import { proposalImpact } from './proposal-impact'
import { comparisonLinks } from './claim-check'
import type { FeatureArgs } from '../../../commands/features'

const metricMessages: Record<MetricFailure, () => string> = {
  metric_not_in_quote: m.app_evidence_metric_missing,
  value_not_in_quote: m.app_evidence_metric_missing,
  unit_not_in_quote: m.app_evidence_unit_missing,
  ambiguous_value: m.app_evidence_metric_missing,
  context_not_in_quote: m.app_evidence_check_context
}

export function projectClaims(
  input: { projectId: string; revision?: number; atRevision?: number },
  profile: Profile
) {
  const snapshot = readRevision(input.projectId, input.atRevision, input.revision)
  const { project, current } = snapshot
  const boundary = publicEvidenceBoundary(project, current)
  const cards = new Map(project.pages.map((page) => [page.id, page]))
  const bodies = new Map<number, string>()
  const claims: (Claim & { version: string; location: { start: number; end: number } })[] = []
  const unverified: { id: string; pageId: string; reason: string; reasonCode: string }[] = []
  for (const evidence of project.evidence ?? []) {
    if (
      evidence.kind !== 'outcome' ||
      !evidence.outcome ||
      (profile !== 'management' && !boundary.allows(evidence))
    )
      continue
    const page = cards.get(evidence.source.pageId)
    const reject = (reasonCode: string, reason: string) =>
      unverified.push({ id: evidence.id, pageId: evidence.source.pageId, reasonCode, reason })
    if (!page || evidence.source.version !== String(page.version)) {
      reject('source_version_changed', m.app_evidence_version_outdated())
      continue
    }
    if (evidence.source.kind !== 'page') {
      reject('page_quote_required', m.app_evidence_page_text_missing())
      continue
    }
    if (!bodies.has(page.version)) bodies.set(page.version, pageText(source(page.version).html) ?? '')
    const quote = pageQuote(bodies.get(page.version)!, evidence.source)
    if (!quote) {
      reject('invalid_source_range', m.app_evidence_location_invalid())
      continue
    }
    const result = checkMetricEvidence(
      evidence.id,
      page.id,
      profile === 'management' ? quote : redactLocalPaths(quote),
      evidence.outcome
    )
    if (result.ok) claims.push({
      ...result.claim,
      version: evidence.source.version,
      location: { start: evidence.source.start, end: evidence.source.end }
    })
    else reject(result.reason, metricMessages[result.reason]())
  }
  const comparisons = comparisonLinks(claims)
  const comparedIds = new Set(
    [...comparisons.conflicts, ...comparisons.reviews].flatMap(({ leftId, rightId }) => [leftId, rightId])
  )
  snapshot.assertCurrent()
  return {
    revision: project.revision,
    currentRevision: snapshot.newerRevision,
    ...comparisons,
    claims: Object.fromEntries(
      claims.filter(({ id }) => comparedIds.has(id)).map(({ id, caseId, ...claim }) => [
        id, { ...claim, caseId: profile === 'management' ? caseId : redactLocalPaths(caseId) }
      ])
    ),
    unverified
  }
}
function submissionPages(projectId: string, profile: Profile) {
  if (profile !== 'management') return []
  return db()
    .prepare('SELECT id,snapshot FROM submissions WHERE project_id=?')
    .all(projectId)
    .map((row) => {
      const snapshot = JSON.parse(String(row.snapshot))
      if (!Array.isArray(snapshot.pages)) throw Error(m.app_submission_references_unreadable())
      return {
        id: String(row.id),
        pageIds: snapshot.pages.map((page: { id: string }) => page.id) as string[]
      }
    })
}

export function sourceImpact(
  input: {
    projectId: string
    revision: number
    pageId: string
    elementId: string
    text: string
  },
  profile: Profile
) {
  const snapshot = readRevision(input.projectId, input.revision)
  const { project, current } = snapshot
  const page = card(project, input.pageId)
  const impact = sourceChangeImpact(
    project,
    input.pageId,
    source(page.version),
    input.elementId,
    input.text,
    submissionPages(project.id, profile)
  )
  snapshot.assertCurrent()
  return { ...impact, currentRevision: snapshot.newerRevision }
}
export function commonImpact(
  input: { projectId: string; revision: number; key: string; value: string },
  profile: Profile
) {
  const snapshot = readRevision(input.projectId, input.revision)
  const { project, current } = snapshot
  const impact = commonChangeImpact(
    project,
    input.key,
    input.value,
    source,
    submissionPages(project.id, profile)
  )
  snapshot.assertCurrent()
  return { ...impact, currentRevision: snapshot.newerRevision }
}

export function previewProposalImpact(input: FeatureArgs<'preview_change_proposal'>, profile: Profile) {
  const snapshot = readRevision(input.projectId, input.atRevision)
  const { project, current } = snapshot
  const { changes } = prepareProposalEdit(project, input.proposalId, input.changeIds, {
    card,
    source,
    applyOperations: (slide, operations) =>
      applyPageDocumentOperations(createPageSource(slide), operations).document,
    conflict: (message) => new Conflict(message, current.revision)
  })
  const impact = proposalImpact(project, changes, source, submissionPages(project.id, profile))
  snapshot.assertCurrent()
  return {
    revision: project.revision,
    currentRevision: snapshot.newerRevision,
    proposalId: input.proposalId,
    ...impact
  }
}
