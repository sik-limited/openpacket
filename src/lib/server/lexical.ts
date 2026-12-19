/**
 * 한국어용 어휘 검색(BM25). 조사가 붙어도 맞도록 글자 2-gram과 낱말을 함께 쓴다
 * ("열쇠를" 검색어가 "열쇠는"과 맞는다). 임베딩 모델 없이 바로 돈다.
 */
const normalizeText = (s: string) => s.normalize('NFC').toLowerCase().replace(/ +/g, ' ').trim()

const MAX_TEXT = 4000

export function lexicalTerms(text: string): string[] {
  const normalized = normalizeText(text.slice(0, MAX_TEXT))
  const terms: string[] = []
  for (const word of normalized.split(/[^\p{L}\p{N}]+/u)) {
    if (!word) continue
    if (word.length >= 2) terms.push('w:' + word)
    // Shared letter pairs alone (e.g. "er" in two names) are not evidence of an English word.
    if (/^[\p{Script=Latin}\p{N}]+$/u.test(word) && word.length > 1) continue
    const chars = Array.from(word)
    if (chars.length === 1) terms.push('c:' + word)
    for (let i = 0; i + 1 < chars.length; i++) terms.push(chars[i] + chars[i + 1])
  }
  return terms
}

export interface LexicalDoc {
  id: string
  text: string
}
export interface LexicalHit {
  id: string
  score: number
}

export function bm25(docs: LexicalDoc[], query: string, limit = 10, k1 = 1.2, b = 0.75): LexicalHit[] {
  const queryTerms = [...new Set(lexicalTerms(query))]
  if (!queryTerms.length || !docs.length) return []
  const tf = docs.map((doc) => {
    const map = new Map<string, number>()
    for (const t of lexicalTerms(doc.text)) map.set(t, (map.get(t) ?? 0) + 1)
    return map
  })
  const lengths = tf.map((m) => [...m.values()].reduce((a, v) => a + v, 0))
  const avg = lengths.reduce((a, v) => a + v, 0) / docs.length || 1
  const df = new Map<string, number>()
  for (const t of queryTerms) df.set(t, tf.filter((m) => m.has(t)).length)
  const hits: LexicalHit[] = []
  tf.forEach((m, i) => {
    let score = 0
    for (const t of queryTerms) {
      const f = m.get(t)
      if (!f) continue
      const n = df.get(t)!
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))
      // 낱말 전체가 맞으면 2-gram보다 무겁게
      const weight = t.startsWith('w:') ? 1.5 : 1
      score += weight * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * lengths[i]) / avg)))
    }
    if (score > 0) hits.push({ id: docs[i].id, score })
  })
  return hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit)
}

/** 검색어와 가장 많이 겹치는 곳을 중심으로 width자 발췌 */
export function snippet(text: string, query: string, width = 90): string {
  if (text.length <= width) return text
  const terms = lexicalTerms(query)
  const grams = new Set(terms.filter((t) => !t.includes(':')))
  const words = terms.filter((term) => term.startsWith('w:')).map((term) => term.slice(2))
  let best = 0,
    bestScore = -1
  const chars = Array.from(text)
  for (let start = 0; start < chars.length; start += 10) {
    const window = chars.slice(start, start + width)
    const normalized = window.join('').toLowerCase()
    let score = words.reduce((sum, word) => sum + (normalized.includes(word) ? word.length : 0), 0)
    for (let i = 0; i + 1 < window.length; i++) if (grams.has(window[i] + window[i + 1])) score++
    if (score > bestScore) {
      bestScore = score
      best = start
    }
  }
  const from = Math.max(0, Math.min(best, chars.length - width))
  return (
    (from > 0 ? '…' : '') +
    chars.slice(from, from + width).join('') +
    (from + width < chars.length ? '…' : '')
  )
}
