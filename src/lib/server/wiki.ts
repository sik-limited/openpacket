import { operationSignal, progress } from './operation.ts'
import { m } from '#lib/paraglide/messages.js'
import { locales } from '#lib/paraglide/runtime.js'
import { execFile } from 'node:child_process'
import { compiledLocalModel, localModelProcess } from './domains/knowledge/local-model.ts'
import { bm25, snippet } from './lexical.ts'
import { pageText } from '../karma/page-document.ts'
import type { Slide, Article } from '../types'

import { concepts } from '../domains/knowledge/ontology.ts'
export { concepts }

export function indexPage(id: string, slide: Slide): Article {
  const body = pageText(slide.html) ?? ''
  return {
    id,
    title: slide.title,
    body,
    notes: slide.notes,
    topics: concepts([slide.title, slide.notes, body].join(' '), true)
  }
}
export function retrieve(articles: Article[], query: string) {
  const wanted = concepts(query)
  const docs = articles.flatMap((a) => {
    const text = `${a.title}\n${a.notes}\n${a.body}`
    return (text.match(/[\s\S]{1,700}/gu) ?? []).map((chunk, i) => ({ id: a.id + ':' + i, text: chunk }))
  })
  const matches = new Map<string, { text: string; score: number }>()
  const byId = new Map(docs.map((d) => [d.id, d.text]))
  for (const hit of bm25(docs, query, docs.length)) {
    const id = hit.id.slice(0, hit.id.lastIndexOf(':'))
    if (!matches.has(id)) matches.set(id, { text: byId.get(hit.id)!, score: hit.score })
  }
  const candidates = articles.map((a) => {
    const hit = matches.get(a.id)
    const topics = wanted.filter((t) => a.topics.includes(t))
    const text = hit?.text ?? [a.title, a.notes, a.body].join(' ')
    return {
      id: a.id,
      title: a.title,
      topics,
      links: a.topics,
      excerpt: snippet(text, query, 125),
      lexical: hit?.score ?? 0,
      score: 0
    }
  })
  const exact = candidates
    .filter((c) => c.topics.length)
    .sort((a, b) => b.topics.length - a.topics.length || b.lexical - a.lexical)
  const words = candidates.filter((c) => c.lexical > 0).sort((a, b) => b.lexical - a.lexical)
  for (const list of [exact, words]) list.forEach((c, i) => (c.score += 1 / (61 + i)))
  const threshold = (words[0]?.lexical ?? 0) * 0.18
  return {
    wanted,
    hits: candidates
      .filter(
        (c) =>
          c.topics.length || (c.lexical > 0 && c.lexical >= threshold && (!wanted.length || c.lexical > 1.2))
      )
      .sort((a, b) => b.score - a.score || b.lexical - a.lexical)
  }
}
async function localRank(input: string) {
  if (process.platform !== 'darwin' || process.env.OPENPACKET_LLM === 'off') return null
  const path = await compiledLocalModel('rank')
  return await new Promise<{ numbers: number[]; gaps: string[] }>((ok, fail) => {
    progress('ranking')
    const child = execFile(
      path,
      { ...localModelProcess(), signal: operationSignal(), timeout: 45000, maxBuffer: 100000 },
      (err, out) => {
        if (err) return fail(err)
        try {
          const obj = JSON.parse(out)
          if (!Array.isArray(obj.numbers) || !Array.isArray(obj.gaps)) throw Error()
          ok(obj)
        } catch {
          fail(new Error(m.app_summary_model_format()))
        }
      }
    )
    child.stdin?.on('error', fail)
    child.stdin?.end(input)
  })
}
export async function rankSuggestions(
  articles: Article[],
  job: string,
  limit: number,
  results: ReturnType<typeof retrieve>
) {
  const { wanted, hits } = results
  const all = new Set(articles.flatMap((a) => a.topics))
  const pool = hits.slice(0, 16)
  const prompt = JSON.stringify({
    job: job.slice(0, 1100),
    skills: [...all],
    limit,
    candidates: pool.map((c, i) => ({
      n: i + 1,
      title: c.title.slice(0, 35),
      evidence: c.excerpt.slice(0, 90)
    }))
  })
  const ai = await localRank(prompt).catch(() => null)
  const choices =
    ai?.numbers.filter((n) => Number.isInteger(n) && n >= 1 && n <= pool.length).map((n) => pool[n - 1]) ?? []
  const strong = hits.filter((h) => h.topics.length || !wanted.length || h.lexical > 3)
  const ranked = Array.from(new Set([...choices, ...strong])).slice(0, limit)
  const order = ranked.map((c) => c.id)
  const coverTitles = new Set<string>(locales.map((locale) => m.app_sample_cover({}, { locale })))
  const cover = articles.find((a) => coverTitles.has(a.title))
  if (cover && order.length && limit > 1) {
    const rest = order.filter((id) => id !== cover.id)
    order.splice(0, order.length, cover.id, ...rest.slice(0, limit - 1))
  }
  return {
    order,
    engine: ai ? m.app_wiki_apple_search() : m.app_wiki_local_search(),
    evidence: order.map((id) => {
      const c = hits.find((h) => h.id === id)
      return {
        id,
        reason:
          id === cover?.id
            ? m.app_project_cover_label()
            : c
              ? [c.topics.join(' · '), c.excerpt].filter(Boolean).join(' — ')
              : ''
      }
    })
  }
}
