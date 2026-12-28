import { m } from '#lib/paraglide/messages.js'
/** Structured claims preserve their original wording and context; no values are inferred. */
export type Claim = {
  id: string
  caseId: string
  pageId: string
  original: string
  metric: string
  target?: string
  period?: string
  baseline?: string
  value: number
  unit: string
}
export type ClaimComparison = { kind: 'conflict' | 'review'; left: Claim; right: Claim; reason: string }
const normalized = (value?: string) => value?.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
const unit = (value: string) => {
  const key = normalized(value)
  if (key === '%' || key === '퍼센트' || key === 'percent') return '%'
  if (key === '%p' || key === '퍼센트포인트' || key === 'percentage point' || key === 'percentage points')
    return '%p'
  return key
}
/** Distinct cases and metrics are unrelated; missing context is never assumed equal. */
export function compareClaims(claims: Claim[]): ClaimComparison[] {
  const result: ClaimComparison[] = []
  for (let i = 0; i < claims.length; i++)
    for (let j = i + 1; j < claims.length; j++) {
      const left = claims[i],
        right = claims[j]
      if (
        left.caseId !== right.caseId ||
        !normalized(left.metric) ||
        normalized(left.metric) !== normalized(right.metric)
      )
        continue
      if (!Number.isFinite(left.value) || !Number.isFinite(right.value)) {
        result.push({ kind: 'review', left, right, reason: m.app_verify_metric() })
        continue
      }
      const sameContext = (['target', 'period', 'baseline'] as const).every(
        (key) => normalized(left[key]) && normalized(left[key]) === normalized(right[key])
      )
      if (!sameContext || !unit(left.unit) || unit(left.unit) !== unit(right.unit)) {
        result.push({ kind: 'review', left, right, reason: m.app_verify_metric_basis() })
        continue
      }
      if (left.value !== right.value)
        result.push({ kind: 'conflict', left, right, reason: m.app_metric_conflict() })
    }
  return result
}
