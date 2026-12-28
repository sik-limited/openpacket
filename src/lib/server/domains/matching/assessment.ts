import { concepts, unmatchedWords } from '../../../domains/knowledge/ontology.ts'
import { dualRoleQuery, passages, type Passage } from '../../../domains/knowledge/experience.ts'
import type { Requirement } from '../../../domains/matching/recommend.ts'
import type { VerifiedEvidence } from './evidence.ts'

type Document = { id: string; version: number; text: string }
type Proof = Pick<Passage, 'pageId' | 'version' | 'location' | 'quote'>
type Gain = { key: string; weight: number }

function duration(text: string) {
  return Number(text.match(/(?<![\d.])(\d{1,2})\s*(?:년(?!도)|years?\b)/iu)?.[1] ?? 0)
}

function terms(text: string) {
  const skills = concepts(text)
  // Remove nested labels produced by the same expression, e.g. '데이터 분석'.
  if (skills.includes('데이터 분석')) return skills.filter((s) => s !== '데이터')
  return skills
}

export function evaluateRequirements(
  documents: Document[],
  requirements: Requirement[],
  links: VerifiedEvidence[]
) {
  const index = new Map<string, Passage[]>()
  const gains = new Map<string, Gain[]>()
  const sources = new Map<string, Passage[]>()
  for (const { id, version, text } of documents) {
    const spans = passages(id, version, text)
    sources.set(id, spans)
    for (const span of spans) {
      const keys = span.roles.length === 2 ? [...span.skills, '디자인 및 개발'] : span.skills
      for (const skill of keys) {
        if (!index.has(skill)) index.set(skill, [])
        index.get(skill)!.push(span)
      }
    }
  }
  const accepted = links.filter((link) => {
    // A clipped manual quote (e.g. just "React") must not bypass an explicit denial.
    const spans = sources.get(link.pageId)
    if (!spans) return true
    const overlapping = spans.filter(
      (p) => p.location.start < link.location.end && p.location.end > link.location.start
    )
    return overlapping.length > 0 && !overlapping.some((p) => p.attribution === 'excluded')
  })
  const rejected = new Set<string>()
  const related = new Set<string>()
  const rows = requirements.map((req) => {
    const joint =
      /^(?:본인 |직접 )?디자인(?:과|\s*(?:및|·|&))\s*개발(?:을)?(?: 직접)?(?: 모두)?(?: 수행)?(?: 경험)?$/u.test(
        req.text
      )
    const skills = joint ? ['디자인 및 개발'] : terms(req.text)
    const any = /또는|혹은|\bor\b/iu.test(req.text)
    const years = duration(req.text)
    const dual = dualRoleQuery(req.text)
    const complex = (!joint && !!unmatchedWords(req.text)) || (any && /및|그리고|\band\b/iu.test(req.text))
    const explicit = accepted.filter(
      (link) => link.requirementId === req.id && (!years || duration(link.quote) >= years)
    )
    const proofs = explicit.map(({ pageId, id }) => ({ pageId, evidenceId: id }))
    const priority = req.kind === 'required' ? 100 : req.kind === 'preferred' ? 10 : 1
    const seen = new Set<string>()
    function gain(pageId: string, key: string, weight: number) {
      const k = JSON.stringify([req.id, key])
      if (seen.has(pageId + '\n' + k)) return
      seen.add(pageId + '\n' + k)
      if (!gains.has(pageId)) gains.set(pageId, [])
      gains.get(pageId)!.push({ key: k, weight })
    }
    for (const link of explicit) gain(link.pageId, 'verified', priority)
    const checks = skills.map((skill) => {
      const matches = index.get(skill) ?? []
      const supported: Proof[] = []
      const uncertain: (Proof & { reason: string })[] = []
      let excluded = false
      for (const { attribution, pageId, version, quote, location, roles } of matches) {
        if (attribution === 'excluded') {
          excluded = true
          rejected.add(pageId)
          continue
        }
        related.add(pageId)
        const proof = { pageId, version, quote, location }
        const reason =
          attribution !== 'performed'
            ? 'mention_only'
            : years && duration(quote) < years
              ? 'duration_unproven'
              : (dual && roles.length !== 2) ||
                  (/개발(?!자)|구현/u.test(req.text) && skill !== '협업' && !roles.includes('development'))
                ? 'role_unproven'
                : undefined
        if (reason) {
          uncertain.push({ ...proof, reason })
          continue
        }
        supported.push(proof)
        if (!complex) gain(pageId, any ? 'any' : skill, priority / (any ? 1 : skills.length))
        else gain(pageId, skill, 0.1 / (1 + Math.log(1 + matches.length)))
      }
      return { skill, supported, uncertain, excluded }
    })
    return { req, checks, proofs, any, complex, years }
  })

  function report(current: string[], proposed: string[]) {
    const now = new Set(current),
      next = new Set(proposed)
    return rows.map(({ req, checks, proofs, any, complex, years }) => {
      function state(selected: Set<string>) {
        if (proofs.some((p) => selected.has(p.pageId))) return 'included'
        if (proofs.length) return 'elsewhere'
        const satisfied = (test: (item: (typeof checks)[number]) => boolean) =>
          checks.length > 0 && (any ? checks.some(test) : checks.every(test))
        if (!complex && satisfied((c) => c.supported.some((p) => selected.has(p.pageId)))) return 'included'
        if (!complex && satisfied((c) => c.supported.length > 0)) return 'elsewhere'
        // A mention alone supplies no experience evidence. A documented action can
        // still require review for ownership, duration or a qualifier we cannot parse.
        if (!checks.length || (complex && any && checks.length === 1)) return 'needs_review'
        if (satisfied((c) => c.supported.length > 0 || c.uncertain.some((p) => p.reason !== 'mention_only')))
          return 'needs_review'
        return 'insufficient'
      }
      const pick = <T extends { pageId: string }>(items: T[]) =>
        items.find((p) => next.has(p.pageId)) ?? items[0]
      return {
        requirement: req,
        status: state(now),
        proposedStatus: state(next),
        operator: any ? 'any' : 'all',
        minimumYears: years || undefined,
        unparsed: complex || !checks.length,
        explicitId: pick(proofs)?.evidenceId,
        missingSkills:
          proofs.length || (any && checks.some((c) => c.supported.length))
            ? []
            : checks.filter((c) => !c.supported.length).map((c) => c.skill),
        conditions: checks.map(({ skill, supported, uncertain, excluded }) => ({
          skill,
          reason: supported.length
            ? 'performed'
            : (pick(uncertain)?.reason ?? (excluded ? 'excluded' : 'not_found')),
          proof: pick(supported),
          currentPageId: supported.find((p) => now.has(p.pageId))?.pageId,
          proposedPageId: supported.find((p) => next.has(p.pageId))?.pageId,
          candidate: supported.length ? undefined : pick(uncertain)
        }))
      }
    })
  }
  for (const id of related) rejected.delete(id)
  return { gains, report, accepted, rejected }
}
