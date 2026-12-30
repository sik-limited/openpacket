import type { Project } from '../../../types'
import { db } from '../../db'
import { bm25, snippet } from '../../lexical'
import { loadMemory, memoryView, topic } from './learning'

// Keep the editor's hot path local and synchronous, even when optional model tools are installed.
// Treat matching slides as examples only. Do not surface notes or copy them into new pages.
export function recall(project: Project, pageId?: string, brief?: string) {
  const sql = db()
  const state = loadMemory(sql, project.id)
  const view = memoryView(project, state)
  if (!state.enabled) return { ...view, feedback: [], learned: [], relatedSlides: [] }
  const pages = new Map(project.pages.filter((p) => !p.archived).map((p) => [p.id, p]))
  const current = pageId && pages.get(pageId)
  const group = new Set(project.order)
  const read = sql.prepare(
    "SELECT substr(json_extract(wiki,'$.body'),1,1800) AS body FROM versions WHERE version=?"
  )
  const body = (version: number) => String(read.get(version)?.body ?? '')
  const query = brief || (current ? current.title + ' ' + body(current.version).slice(0, 160) : project.title)
  const feedback = view.feedback.filter((f) => !f.pageId || (current && f.pageId === current.id))
  const matches = bm25(
    feedback.map((f) => ({ id: f.id, text: f.key + ' ' + f.text })),
    query,
    10
  )
  const scores = new Map(matches.map((m) => [m.id, m.score]))
  feedback.sort(
    (a, b) =>
      Number(!!b.pageId) - Number(!!a.pageId) ||
      (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
      b.confirmations - a.confirmations
  )
  const selected = feedback
    .filter((f, i) => feedback.findIndex((other) => topic(other.key) === topic(f.key)) === i)
    .slice(0, 8)
  const relatedSlides = []
  const docs = [...pages.values()]
    .filter((p) => p.id !== pageId)
    .map((p) => ({
      id: p.id,
      text: p.title + ' ' + body(p.version)
    }))
  const examples = new Set(
    state.observations
      .filter((o) => o.feature === 'example' && pages.get(o.pageId)?.version === o.version)
      .map((o) => o.pageId)
  )
  const boost = (id: string) => (group.has(id) ? 1.25 : 1) * (examples.has(id) ? 1.4 : 1)
  const hits = bm25(docs, query, 20).sort((a, b) => b.score * boost(b.id) - a.score * boost(a.id))
  const ids = new Set(hits.map((h) => h.id))
  const index = pageId ? project.order.indexOf(pageId) : -1
  const anchor = index < 0 ? project.order.length : index
  const neighbors = project.order
    .map((id, i) => ({ id, distance: Math.abs(i - anchor) }))
    .sort((a, b) => a.distance - b.distance)
    .map((entry) => entry.id)
  for (const id of new Set([...ids, ...[...examples].filter((id) => group.has(id)), ...neighbors])) {
    const page = pages.get(id)
    if (!page || id === pageId) continue
    relatedSlides.push({
      pageId: id,
      version: page.version,
      title: page.title,
      via: ids.has(id) ? 'match' : examples.has(id) ? 'correction' : 'neighbor',
      editedByUser: examples.has(id),
      visibility: page.visibility ?? 'review',
      excerpt: snippet(body(page.version), query, 160)
    })
    if (relatedSlides.length === 3) break
  }
  return {
    ...view,
    feedback: selected,
    learned: view.learned.filter((p) => !selected.some((f) => topic(f.key) === p.feature)),
    relatedSlides
  }
}
