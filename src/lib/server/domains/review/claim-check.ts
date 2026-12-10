import { m } from '#lib/paraglide/messages.js'
import { compareClaims, type Claim } from '../../../domains/review/consistency.ts'
import { claimCheckSchema } from '../../../commands/claimCheckSchema.ts'
/** Only compares the supplied assertions; the caller owns source and visibility validation. */
export function comparisonLinks(claims: Claim[]) {
  const conflicts: { leftId: string; rightId: string; reason: string }[] = []
  const reviews: typeof conflicts = []
  for (const { kind, left, right, reason } of compareClaims(claims)) {
    const group = kind === 'conflict' ? conflicts : reviews
    group.push({ leftId: left.id, rightId: right.id, reason })
  }
  return { conflicts, reviews, claimCount: claims.length }
}

export function checkClaims(input: unknown) {
  const { claims } = claimCheckSchema.parse(input)
  if (new Set(claims.map((claim) => claim.id)).size !== claims.length)
    throw Error(m.app_review_claim_duplicate_id())
  return comparisonLinks(claims)
}

export { claimCheckSchema }
