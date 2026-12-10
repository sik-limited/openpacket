import { redactLocalPaths } from '../../../domains/knowledge/redact.ts'
import type { SummaryResult } from './summaries.ts'
/** Only sanitize the outward copy; never modify the stored summary or local source. */
export function publicSummary(summary: SummaryResult): SummaryResult {
  if (summary.status !== 'ready') return summary
  return {
    ...summary,
    sentences: summary.sentences.map((sentence) => ({
      ...sentence,
      text: redactLocalPaths(sentence.text),
      sources: sentence.sources.map((source) => ({ ...source, quote: redactLocalPaths(source.quote) }))
    }))
  }
}
