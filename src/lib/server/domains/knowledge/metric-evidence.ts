import type { Claim } from '../../../domains/review/consistency.ts'
import type { Evidence } from '../../../domains/knowledge/evidence.ts'

export const normalizeMetricText = (text: string) =>
  text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()

export type MetricFailure =
  | 'metric_not_in_quote'
  | 'value_not_in_quote'
  | 'unit_not_in_quote'
  | 'ambiguous_value'
  | 'context_not_in_quote'

function unitsFor(unit: string) {
  const percent = ['%', '퍼센트', 'percent']
  const points = ['%p', '%포인트', '퍼센트포인트', 'percentage point', 'percentage points']
  if (percent.includes(unit)) return percent
  if (points.includes(unit)) return points
  return [unit]
}

function hasUnit(suffix: string, unit: string) {
  return unitsFor(unit).some((alias) => {
    if (!suffix.startsWith(alias)) return false
    const following = suffix.slice(alias.length)
    if (/[a-z]$/u.test(alias)) return !/^[a-z]/u.test(following)
    return !['%', '퍼센트'].includes(alias) || !/^(?:p|포인트)/iu.test(following.trimStart())
  })
}

export function checkMetricEvidence(
  id: string,
  pageId: string,
  original: string,
  outcome: NonNullable<Evidence['outcome']>
): { ok: true; claim: Claim } | { ok: false; reason: MetricFailure } {
  const quote = normalizeMetricText(original)
  const metric = normalizeMetricText(outcome.metric)
  const unit = normalizeMetricText(outcome.unit)
  if (!metric || !quote.includes(metric)) return { ok: false, reason: 'metric_not_in_quote' }
  if (!unit) return { ok: false, reason: 'unit_not_in_quote' }
  const values = new Set<number>()
  let valuePresent = false
  for (const sentence of quote.split(/(?<=[.!?;])\s+/u)) {
    if (!sentence.includes(metric)) continue
    const numbers = sentence.matchAll(/(?<![\d.,])[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\d.,])/gu)
    for (const number of numbers) {
      const value = Number(number[0].replace(/,/gu, '').replace('−', '-'))
      if (value === outcome.value) valuePresent = true
      const suffix = sentence.slice(number.index + number[0].length).trimStart()
      if (hasUnit(suffix, unit)) values.add(value)
    }
  }
  if (!valuePresent) return { ok: false, reason: 'value_not_in_quote' }
  if (!values.has(outcome.value)) return { ok: false, reason: 'unit_not_in_quote' }
  if (values.size !== 1) return { ok: false, reason: 'ambiguous_value' }
  const contexts = [outcome.target, outcome.period, outcome.baseline].map((text) =>
    normalizeMetricText(text ?? '')
  )
  if (!outcome.caseId || contexts.some((text) => !text || !quote.includes(text)))
    return { ok: false, reason: 'context_not_in_quote' }

  return {
    ok: true,
    claim: {
      ...outcome,
      id,
      pageId,
      original,
      metric,
      unit,
      target: contexts[0],
      period: contexts[1],
      baseline: contexts[2]
    }
  }
}
