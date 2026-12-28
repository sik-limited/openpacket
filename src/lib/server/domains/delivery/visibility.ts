import { visibility } from '../../../domains/knowledge/evidence.ts'
export function restrictedVisibility(
  before?: 'public' | 'internal' | 'review',
  now?: 'public' | 'internal' | 'review'
) {
  if (visibility(before) === 'internal' || visibility(now) === 'internal') return 'internal' as const
  if (visibility(before) !== 'public' || visibility(now) !== 'public') return 'review' as const
  return 'public' as const
}
