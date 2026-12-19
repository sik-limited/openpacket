import { m } from '#lib/paraglide/messages.js'
import type { Project, Slide } from '../../../types'
import {
  extractRequirements,
  coverage,
  planOrder,
  replacement,
  evidenceStage,
  type Requirement,
  type Rules
} from '../../../domains/matching/recommend.ts'
import { redactLocalPaths } from '../../../domains/knowledge/redact.ts'
import { bm25 } from '../../lexical.ts'
import { pageText } from '../../../karma/page-document.ts'
import { validateOrder } from '../../../domains/sequences/constraints.ts'
import { enforceDependencies, validateDependencyGraph } from '../../../domains/sequences/dependencies.ts'
import { sequenceState } from '../../../domains/sequences/group-order.ts'
import type { VerifiedEvidence } from './evidence.ts'

/** Server-side adapters may supply evidence only after verifying its provenance, visibility and page version. */
export function reviewRecommendation(
  project: Project,
  job: string,
  limit: number,
  target?: string,
  verifiedEvidence: VerifiedEvidence[] = [],
  readSource?: (version: number) => Slide,
  options: { sequenceId?: string | null; requirements?: Requirement[]; publicPages?: Set<string> } = {}
) {
  const requirements = options.requirements ?? extractRequirements(job)
  const sequenceId = options.sequenceId === undefined ? (project.activeGroupId ?? null) : options.sequenceId
  const { order, rules: baseRules } = sequenceState(project, sequenceId)
  const byId = new Map(project.pages.map((page) => [page.id, page]))
  const requirementIds = new Set(requirements.map((req) => req.id))
  const evidence = verifiedEvidence.filter(
    (item) =>
      requirementIds.has(item.requirementId) &&
      item.visibility === 'public' &&
      byId.get(item.pageId)?.visibility === 'public' &&
      !byId.get(item.pageId)?.archived &&
      (options.publicPages?.has(item.pageId) ?? true) &&
      item.pageVisibility === 'public' &&
      item.quote.trim()
  )
  const precedes = Object.entries(project.dependencies ?? {}).flatMap(([after, dep]) =>
    dep.requires.map((before) => ({ before, after }))
  )
  const rules: Rules = {
    required: baseRules?.required ?? [],
    excluded: baseRules?.excluded ?? [],
    fixed: baseRules?.fixed ?? [],
    precedes
  }
  validateDependencyGraph(project, project.dependencies ?? {})
  const eligible = project.pages.filter(
    (page) => page.visibility === 'public' && !page.archived && (options.publicPages?.has(page.id) ?? true)
  )
  const documents = readSource
    ? eligible.map((page) => ({ id: page.id, text: pageText(readSource(page.version).html) ?? '' }))
    : []
  const query = options.requirements ? [...requirements.map(({ text }) => text), job].join('\n') : job
  const lexical = new Map(bm25(documents, query, documents.length).map((hit) => [hit.id, hit.score]))
  const candidates = eligible.map((page) => {
    const links = evidence.filter((item) => item.pageId === page.id)
    const kinds = new Set(links.map((item) => item.kind))
    const clarity = ['role', 'decision', 'outcome'].filter((kind) => kinds.has(kind)).length
    return {
      id: page.id,
      score: (lexical.get(page.id) ?? 0) + links.length * 3 + clarity * 2,
      clarity,
      stage: evidenceStage(kinds),
      evidenceIds: links
        .filter((item) => item.kind === 'outcome' && item.outcomeKey)
        .map((item) => item.outcomeKey!)
    }
  })
  const publicPages = new Set(candidates.map((page) => page.id))
  let plan = candidates.length
    ? planOrder(order, candidates, limit, rules)
    : {
        ok: false as const,
        order: [...order],
        reason: m.app_matching_no_public_candidates(),
        minimum: undefined
      }
  if (plan.ok) {
    try {
      if (!plan.order.length || plan.order.length > limit || plan.order.some((id) => !publicPages.has(id)))
        throw Error(m.app_matching_public_group_failed())
      validateOrder(project, plan.order, baseRules)
      enforceDependencies(project, plan.order, baseRules)
    } catch (error) {
      plan = {
        ok: false,
        order: [...order],
        reason: error instanceof Error ? error.message : m.app_matching_group_rules_conflict(),
        minimum: undefined
      }
    }
  }
  let alternatives: ReturnType<typeof replacement> | undefined
  if (target) {
    if (order.some((id) => !publicPages.has(id)))
      alternatives = { ok: false, reason: m.app_matching_group_private_slide() }
    else {
      alternatives = replacement(order, target, candidates, rules, evidence)
      if (alternatives.ok) {
        const valid = alternatives.options.filter((option) => {
          try {
            validateOrder(project, option.order, baseRules)
            enforceDependencies(project, option.order, baseRules)
            return option.order.length <= limit
          } catch {
            return false
          }
        })
        alternatives = valid.length
          ? { ok: true, options: valid }
          : { ok: false, reason: m.app_matching_no_valid_replacement() }
      }
    }
  }
  const mentioned = new Set([
    ...order,
    ...plan.order,
    ...evidence.map(({ pageId }) => pageId),
    ...(alternatives?.ok ? alternatives.options.map(({ id }) => id) : [])
  ])
  return {
    revision: project.revision,
    sequenceId,
    currentOrder: order,
    requirements: coverage(requirements, evidence, order, plan.ok ? plan.order : undefined).map(
      ({ evidence: matches, ...row }) => ({ ...row, evidenceIds: matches.map(({ id }) => id) })
    ),
    evidence: Object.fromEntries(
      evidence.map(({ id, pageId, version, location, quote, kind }) => [id, { pageId, version, location, quote, kind }])
    ),
    plan,
    alternatives,
    titles: Object.fromEntries(
      eligible.filter(({ id }) => mentioned.has(id)).map(({ id, title }) => [id, redactLocalPaths(title)])
    )
  }
}
