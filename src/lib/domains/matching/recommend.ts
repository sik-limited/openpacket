import { m } from '#lib/paraglide/messages.js'
import { visibility, type Visibility } from '../knowledge/evidence.ts'

export type Requirement = {
  id: string
  text: string
  kind: 'required' | 'preferred' | 'responsibility'
  start?: number
  end?: number
}
export type MatchEvidence = {
  requirementId: string
  pageId: string
  quote: string
  visibility?: Visibility
  pageVisibility?: Visibility
  kind?: string
  outcomeKey?: string
}
export type Candidate = {
  id: string
  score: number
  section?: 'cover' | 'profile' | 'overview' | 'closing'
  prerequisiteOnly?: boolean
  gains?: { key: string; weight: number }[]
  evidenceIds?: string[]
  stage?: 'problem' | 'decision' | 'outcome'
  clarity?: number
}
/** Assign stages only from explicitly verified evidence kinds. */
export function evidenceStage(kinds: Iterable<string | undefined>): Candidate['stage'] {
  const found = new Set(kinds)
  return found.has('case')
    ? 'problem'
    : found.has('decision')
      ? 'decision'
      : found.has('outcome')
        ? 'outcome'
        : undefined
}
export type Rules = {
  required: string[]
  excluded: string[]
  fixed: { pageId: string; position: number }[]
  precedes?: { before: string; after: string }[]
}

/** Extract explicitly labelled lines throughout the job text, preserving offsets. */
export function extractRequirements(job: string): Requirement[] {
  const results: Requirement[] = []
  let kind: Requirement['kind'] | undefined
  const lines = job.match(/[^\n]*(?:\n|$)/g) ?? []
  let offset = 0
  for (const line of lines) {
    const content = line.replace(/\r?\n$/, '')
    const prefix = content.match(/^\s*([^:：]{1,32})[:：]\s*/u)
    const heading = prefix?.[1].trim() ?? content.trim()
    const label =
      /^(?:필수(?:\s*(?:요건|조건|사항))?|자격\s*요건|지원\s*자격|required(?:\s+qualifications?)?)$/iu.test(
        heading
      )
        ? 'required'
        : /^(?:우대(?:\s*(?:요건|조건|사항))?|preferred(?:\s+qualifications?)?)$/iu.test(heading)
          ? 'preferred'
          : /^(?:주요\s*업무|담당\s*업무|responsibilities)$/iu.test(heading)
            ? 'responsibility'
            : undefined
    if (label) kind = label
    if (kind && content.trim() && (!label || prefix)) {
      const leading =
        label && prefix ? prefix[0].length : (content.match(/^\s*(?:[-*•]\s*)?/)?.[0].length ?? 0)
      const text = content.slice(leading).trimEnd()
      if (text)
        results.push({
          id: `requirement-${offset + leading}`,
          text,
          kind,
          start: offset + leading,
          end: offset + leading + text.length
        })
    }
    offset += line.length
  }
  return results
}

/** Evidence is supplied explicitly; unclassified or private material cannot establish public coverage. */
export function coverage<E extends MatchEvidence>(
  requirements: Requirement[],
  evidence: E[],
  selected: string[],
  proposed?: string[]
) {
  const present = new Set(selected)
  const proposedPages = proposed && new Set(proposed)
  return requirements.map((requirement) => {
    const matches = evidence.filter(
      (e) =>
        e.requirementId === requirement.id &&
        e.quote.trim() &&
        visibility(e.visibility) === 'public' &&
        visibility(e.pageVisibility) === 'public'
    )
    const statusIn = (pages: Set<string>) =>
      matches.some((item) => pages.has(item.pageId))
        ? ('included' as const)
        : matches.length
          ? ('elsewhere' as const)
          : ('insufficient' as const)
    return {
      requirement,
      status: statusIn(present),
      proposedStatus: proposedPages && statusIn(proposedPages),
      evidence: matches
    }
  })
}

export function planOrder(current: string[], candidates: Candidate[], limit: number, rules: Rules) {
  const fail = (reason: string, minimum?: number) => ({
    ok: false as const,
    order: [...current],
    reason,
    minimum
  })
  if (!Number.isInteger(limit) || limit < 0) return fail(m.app_invalid_slide_count())
  const byId = new Map(candidates.map((c) => [c.id, c]))
  if (byId.size !== candidates.length) return fail(m.app_duplicate_candidate())
  const excluded = new Set(rules.excluded)
  const fixedIds = new Set<string>(),
    fixedAt = new Map<number, string>()
  for (const fixed of rules.fixed) {
    if (
      !Number.isInteger(fixed.position) ||
      fixed.position < 0 ||
      fixed.position >= limit ||
      fixedAt.has(fixed.position) ||
      fixedIds.has(fixed.pageId)
    )
      return fail(m.app_position_conflict())
    fixedAt.set(fixed.position, fixed.pageId)
    fixedIds.add(fixed.pageId)
  }
  const parents = new Map<string, string[]>()
  for (const edge of rules.precedes ?? [])
    parents.set(edge.after, [...(parents.get(edge.after) ?? []), edge.before])
  const closure = (ids: Iterable<string>): Set<string> | undefined => {
    const result = new Set<string>(),
      visiting = new Set<string>()
    const add = (id: string): boolean => {
      if (result.has(id)) return true
      if (visiting.has(id) || excluded.has(id) || !byId.has(id)) return false
      visiting.add(id)
      for (const parent of parents.get(id) ?? []) if (!add(parent)) return false
      visiting.delete(id)
      result.add(id)
      return true
    }
    for (const id of ids) if (!add(id)) return undefined
    return result
  }
  const mandatory = closure([...rules.required, ...fixedIds])
  if (!mandatory) return fail(m.app_mandatory_cycle())
  const minimum = Math.max(mandatory.size, ...rules.fixed.map((f) => f.position + 1), 0)
  if (minimum > limit) return fail(m.app_minimum_over_limit(), minimum)
  const selected = new Set(mandatory),
    remaining = candidates.filter((item) => !excluded.has(item.id))
  const occupied = new Set([...selected].map((id) => byId.get(id)?.section))
  const covered = new Set([...selected].flatMap((id) => byId.get(id)?.evidenceIds ?? []))
  const satisfied = new Set([...selected].flatMap((id) => byId.get(id)?.gains?.map((g) => g.key) ?? []))
  function marginal(needed: Set<string> | undefined) {
    const added = new Map<string, number>()
    for (const id of needed ?? []) {
      if (selected.has(id)) continue
      for (const { key, weight } of byId.get(id)?.gains ?? []) if (!satisfied.has(key)) added.set(key, weight)
    }
    return [...added.values()].reduce((sum, n) => sum + n, 0)
  }
  while (selected.size < limit) {
    const ranked = remaining
      .filter((c) => !selected.has(c.id) && !c.prerequisiteOnly && (!c.section || !occupied.has(c.section)))
      .map((candidate) => {
        const needed = closure([candidate.id])
        return { candidate, needed, gain: marginal(needed) }
      })
      .filter((entry) => entry.needed && new Set([...selected, ...entry.needed]).size <= limit)
    if (!ranked.length) break
    ranked.sort((a, b) => {
      const weight = (c: Candidate) =>
        c.score + (c.clarity ?? 0) * 0.01 - ((c.evidenceIds ?? []).some((id) => covered.has(id)) ? 1000 : 0)
      return (
        b.gain - a.gain ||
        weight(b.candidate) - weight(a.candidate) ||
        a.candidate.id.localeCompare(b.candidate.id)
      )
    })
    for (const id of ranked[0].needed!) {
      selected.add(id)
      occupied.add(byId.get(id)?.section)
      for (const gain of byId.get(id)?.gains ?? []) satisfied.add(gain.key)
      for (const key of byId.get(id)?.evidenceIds ?? []) covered.add(key)
    }
  }
  if (!selected.size && candidates.length) return fail(m.app_no_candidates())
  if ([...fixedAt.keys()].some((position) => position >= selected.size))
    return fail(m.app_too_few_for_pin(), minimum)
  // Give each prerequisite the deadline of its earliest fixed descendant.
  const deadlines = new Map<string, number>()
  const mark = (id: string, deadline: number) => {
    if ((deadlines.get(id) ?? Infinity) <= deadline) return
    deadlines.set(id, deadline)
    for (const parent of parents.get(id) ?? []) if (selected.has(parent)) mark(parent, deadline - 1)
  }
  for (const [position, id] of fixedAt) mark(id, position)
  const sectionOrder = { cover: -3, profile: -2, overview: -1, closing: 3 }
  const stage = { problem: 0, decision: 1, outcome: 2 }
  function positionOf(id: string) {
    const candidate = byId.get(id)!
    return candidate.section ? sectionOrder[candidate.section] : stage[candidate.stage ?? 'decision']
  }
  const ordered: string[] = [],
    pending = new Set(selected)
  for (let position = 0; position < selected.size; position++) {
    const ready = (id: string) => (parents.get(id) ?? []).every((parent) => !pending.has(parent))
    const forced = fixedAt.get(position)
    const options = [...pending]
      .filter((id) => !fixedIds.has(id) && ready(id))
      .sort(
        (a, b) =>
          (deadlines.get(a) ?? Infinity) - (deadlines.get(b) ?? Infinity) ||
          positionOf(a) - positionOf(b) ||
          byId.get(b)!.score - byId.get(a)!.score
      )
    const next = forced ?? options[0]
    if (!next || !pending.has(next) || !ready(next) || (deadlines.get(next) ?? Infinity) < position)
      return fail(m.app_dependencies_conflict())
    ordered.push(next)
    pending.delete(next)
  }
  return { ok: true as const, order: ordered }
}

export function replacement(
  current: string[],
  target: string,
  candidates: Candidate[],
  rules: Rules,
  evidence: MatchEvidence[]
) {
  const index = current.indexOf(target)
  if (index < 0 || current.lastIndexOf(target) !== index)
    return { ok: false as const, reason: m.app_replacement_missing() }
  if (rules.required.includes(target) || rules.fixed.some((f) => f.pageId === target))
    return { ok: false as const, reason: m.app_replacement_locked() }
  const old = new Set(
    evidence
      .filter(
        (e) =>
          e.pageId === target &&
          visibility(e.visibility) === 'public' &&
          visibility(e.pageVisibility) === 'public'
      )
      .map((e) => e.requirementId)
  )
  const options = candidates
    .filter((c) => !current.includes(c.id) && !rules.excluded.includes(c.id))
    .flatMap((candidate) => {
      const order = [...current]
      order[index] = candidate.id
      if (
        (rules.precedes ?? []).some(
          (edge) =>
            order.includes(edge.after) &&
            (!order.includes(edge.before) || order.indexOf(edge.before) >= order.indexOf(edge.after))
        )
      )
        return []
      const next = new Set(
        evidence
          .filter(
            (e) =>
              e.pageId === candidate.id &&
              visibility(e.visibility) === 'public' &&
              visibility(e.pageVisibility) === 'public'
          )
          .map((e) => e.requirementId)
      )
      const allFor = (pages: string[]) =>
        new Set(
          evidence
            .filter(
              (e) =>
                pages.includes(e.pageId) &&
                visibility(e.visibility) === 'public' &&
                visibility(e.pageVisibility) === 'public' &&
                e.quote.trim()
            )
            .map((e) => e.requirementId)
        )
      const prior = allFor(current),
        after = allFor(order)
      return [
        {
          id: candidate.id,
          order,
          gained: [...after].filter((id) => !prior.has(id)),
          lost: [...prior].filter((id) => !after.has(id)),
          pageGained: [...next].filter((id) => !old.has(id)),
          pageLost: [...old].filter((id) => !next.has(id))
        }
      ]
    })
  return options.length
    ? { ok: true as const, options }
    : { ok: false as const, reason: m.app_replacement_none() }
}
