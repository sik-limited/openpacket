import { lexicalTerms } from '../../lexical.ts'
import { dot } from '../knowledge/semantic-index.ts'
import type { Citation } from './graph.ts'

export type Candidate = { citation: Citation; relevance: number; vector?: number[] }
const stopWords = new Set(
  'a an and about are find for from give how in is me of or show some that the to was what which with 경험 관련 그 다음 대한 대해 무엇 왜 어떤 찾아 주세요 줘 근거 알려 그리고 함께 결과 설명'.split(
    ' '
  )
)
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const stem = (word: string) =>
  word.length > 2 ? word.replace(/(?:하였다|했다|에서|으로|까지|처럼|[은는이가을를의만])$/u, '') : word

export function searchFacets(query: string, requested?: string[]) {
  const inferred = query
    .replace(
      /(역할|작업|부분|수치|성과|지표|기간|조건|기준|결과|내용|근거|전후|범위|속도|비율|이유)(?:과|와)\s+/gu,
      '$1\n'
    )
    .split(/\n+|\s+(?:and|및|그리고)\s+|[;；,，](?!\d)/iu)
    .map((part) => part.trim())
    .filter(Boolean)
  const facets = new Map<string, string>()
  for (const text of requested ?? inferred) {
    const key = normalize(text)
    if (key && !facets.has(key)) facets.set(key, text.slice(0, 500))
  }
  return facets.size ? [...facets.values()].slice(0, 12) : [query.slice(0, 500)]
}

function words(text: string) {
  return [...new Set((normalize(text).match(/[\p{L}\p{N}]+/gu) ?? []).map(stem))]
}

function citationKey(citation: Citation) {
  return citation.quote ? 'quote:' + normalize(citation.quote) : 'reference:' + citation.id
}

export function compose(
  candidates: Candidate[],
  facets: string[],
  pageLimit: number,
  citationLimit: number,
  target?: number[]
) {
  const allWords = facets.map((facet) => words(facet).filter((word) => !stopWords.has(word)))
  // Shared subject words help retrieval, but distinct terms distinguish the requested facets.
  const facetWords = allWords.map((terms, index) => {
    const distinct = terms.filter((term) => !allWords.some((other, i) => i !== index && other.includes(term)))
    return distinct.length ? distinct : terms
  })
  const facetTerms = facetWords.map((terms) => [...new Set(lexicalTerms(terms.join(' ')))])
  const weights = new Map<string, number>()
  for (const terms of facetTerms)
    for (const term of terms)
      weights.set(
        term,
        (weights.get(term) ?? 0) + (term.startsWith('w:') ? 2 : 1) / (2 * terms.length * facets.length)
      )
  const remaining = candidates.map((item) => {
    const quoteWords = words((item.citation.quote ?? '').slice(0, 100000))
    const lookup = new Set(lexicalTerms(quoteWords.join(' ')))
    return {
      ...item,
      words: new Set(quoteWords),
      terms: [...weights.keys()].filter((term) => lookup.has(term)),
      key: citationKey(item.citation)
    }
  })
  const chosen: (typeof remaining)[number][] = []
  const pages = new Set<string>()
  const sources = new Set<string>()
  const basis: number[][] = []
  const residual = target?.slice()

  while (chosen.length < citationLimit) {
    let best: (typeof remaining)[number] | undefined
    let bestScore = -Infinity
    for (const item of remaining) {
      if (sources.has(item.key) || (pages.size >= pageLimit && !pages.has(item.citation.pageId))) continue
      const lexicalGain = item.terms.reduce((sum, term) => sum + (weights.get(term) ?? 0), 0)
      const semanticGain =
        residual && item.vector && item.citation.quote ? Math.max(0, dot(residual, item.vector)) : 0
      // Keep single-fact ranking stable. In composition, unfinished parts can outweigh the initial rank.
      const score =
        facets.length === 1 ? item.relevance : lexicalGain + 0.35 * semanticGain + 0.08 * item.relevance
      if (score > bestScore) {
        best = item
        bestScore = score
      }
    }
    if (!best) break
    chosen.push(best)
    sources.add(best.key)
    pages.add(best.citation.pageId)
    for (const term of best.terms) weights.delete(term)

    // Project the query onto the orthogonal span of selected quote vectors.
    if (residual && best.vector && best.citation.quote) {
      const next = best.vector.slice()
      for (const axis of basis) {
        const coefficient = dot(next, axis)
        for (const [i, value] of axis.entries()) next[i] -= coefficient * value
      }
      const length = Math.sqrt(dot(next, next))
      if (length > 1e-6) {
        const axis = next.map((value) => value / length)
        basis.push(axis)
        const coefficient = dot(residual, axis)
        for (const [i, value] of axis.entries()) residual[i] -= coefficient * value
      }
    }
  }
  return {
    citations: chosen.map((item) => item.citation),
    coverage: facets.map((query, i) => {
      const needed = facetWords[i]
      return {
        query,
        citationIds: chosen
          .filter((item) => needed.length && needed.every((word) => item.words.has(word)))
          .map((item) => item.citation.id)
      }
    })
  }
}
