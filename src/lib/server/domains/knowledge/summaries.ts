import { transaction } from '../../transaction.ts'
import { m } from '#lib/paraglide/messages.js'
import type { DatabaseSync } from 'node:sqlite'

export type Citation = {
  pageId: string
  version: number
  field: 'body' | 'notes'
  start: number
  end: number
  quote: string
}
export type SummarySentence = { text: string; sources: Citation[] }
export type SummaryInput = { pageId: string; version: number; title: string; body: string; notes: string }
export type Generator = (source: SummaryInput) => Promise<SummarySentence[] | null>
export type SummaryResult =
  | { status: 'ready'; projectId: string; pageId: string; version: number; sentences: SummarySentence[] }
  | { status: 'missing' | 'stale' | 'unavailable'; message: string }

export function initializeSummaries(db: DatabaseSync) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS wiki_summaries(project TEXT NOT NULL, page_id TEXT NOT NULL, version INTEGER NOT NULL, sentences TEXT NOT NULL, dependencies TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(project,page_id,version));`
  )
}
function project(db: DatabaseSync, projectId: string) {
  const row = db.prepare('SELECT data FROM projects WHERE id=?').get(projectId)
  if (!row) throw Error(m.app_backup_project_missing())
  const parsed = JSON.parse(String(row.data)) as { pages: { id: string; version: number }[] }
  return parsed
}
function inputs(db: DatabaseSync, projectId: string, pageId: string): SummaryInput {
  const page = project(db, projectId).pages.find((item) => item.id === pageId)
  if (!page) throw Error(m.app_summary_slide_outside_project())
  const row = db.prepare('SELECT wiki FROM versions WHERE version=?').get(page.version)
  if (!row) throw Error(m.app_summary_source_version_missing())
  const article = JSON.parse(String(row.wiki)) as { id: string; title: string; body: string; notes: string }
  if (article.id !== pageId || typeof article.body !== 'string' || typeof article.notes !== 'string')
    throw Error(m.app_summary_source_unverified())
  return { pageId, version: page.version, title: article.title, body: article.body, notes: article.notes }
}
function validate(sentences: SummarySentence[], sources: Map<string, SummaryInput>) {
  if (!Array.isArray(sentences) || !sentences.length || sentences.length > 30)
    throw Error(m.app_summary_no_sentences())
  const deps = new Map<string, { pageId: string; version: number }>()
  for (const sentence of sentences) {
    if (
      !sentence ||
      typeof sentence.text !== 'string' ||
      !sentence.text.trim() ||
      sentence.text.length > 4000 ||
      !Array.isArray(sentence.sources) ||
      !sentence.sources.length
    )
      throw Error(m.app_summary_sentence_no_source())
    for (const citation of sentence.sources) {
      const source = sources.get(citation.pageId)
      if (
        !source ||
        citation.version !== source.version ||
        (citation.field !== 'body' && citation.field !== 'notes') ||
        !Number.isSafeInteger(citation.start) ||
        !Number.isSafeInteger(citation.end) ||
        citation.start < 0 ||
        citation.end <= citation.start ||
        typeof citation.quote !== 'string' ||
        !citation.quote.trim() ||
        source[citation.field].slice(citation.start, citation.end) !== citation.quote
      )
        throw Error(m.app_summary_range_mismatch())
      deps.set(source.pageId, { pageId: source.pageId, version: source.version })
    }
  }
  return [...deps.values()]
}
export function readSummary(db: DatabaseSync, projectId: string, pageId: string): SummaryResult {
  initializeSummaries(db)
  const current = inputs(db, projectId, pageId)
  const row = db
    .prepare('SELECT sentences,dependencies FROM wiki_summaries WHERE project=? AND page_id=? AND version=?')
    .get(projectId, pageId, current.version)
  if (!row) {
    const older = db
      .prepare('SELECT 1 FROM wiki_summaries WHERE project=? AND page_id=? LIMIT 1')
      .get(projectId, pageId)
    return {
      status: older ? 'stale' : 'missing',
      message: older ? m.app_summary_source_changed() : m.app_summary_not_saved()
    }
  }
  const dependencies = JSON.parse(String(row.dependencies)) as { pageId: string; version: number }[]
  const sources = new Map<string, SummaryInput>()
  try {
    for (const dep of dependencies) {
      const item = inputs(db, projectId, dep.pageId)
      if (item.version !== dep.version) return { status: 'stale', message: m.app_summary_slide_changed() }
      sources.set(item.pageId, item)
    }
    const sentences = JSON.parse(String(row.sentences)) as SummarySentence[]
    const verified = validate(sentences, sources)
    if (verified.length !== dependencies.length || !sources.has(pageId))
      throw Error(m.app_summary_invalid_dependency())
    return { status: 'ready', projectId, pageId, version: current.version, sentences }
  } catch {
    return { status: 'stale', message: m.app_summary_citation_unverified() }
  }
}
/** Inference runs outside the write transaction; every dependency is checked again under the write lock. */
export async function generateSummary(
  db: DatabaseSync,
  projectId: string,
  pageId: string,
  generate: Generator
): Promise<SummaryResult> {
  initializeSummaries(db)
  const initial = inputs(db, projectId, pageId)
  const sentences = await generate(initial)
  if (sentences === null)
    return {
      status: 'unavailable',
      message: m.app_summary_local_model_unavailable()
    }
  const ids = new Set([
    pageId,
    ...sentences.flatMap((sentence) => sentence.sources?.map((source) => source.pageId) ?? [])
  ])
  // Capture only project-scoped inputs; the generator cannot cite another project's pages.
  const sources = new Map([...ids].map((id) => [id, inputs(db, projectId, id)]))
  if (sources.get(pageId)?.version !== initial.version)
    return { status: 'stale', message: m.app_summary_changed_during_generation() }
  const deps = validate(sentences, sources)
  if (!deps.some((dep) => dep.pageId === pageId && dep.version === initial.version))
    throw Error(m.app_summary_target_source_required())
  return transaction<SummaryResult>(db, () => {
    const latest = project(db, projectId),
      versions = new Map(latest.pages.map((item) => [item.id, item.version]))
    if (deps.some((dep) => versions.get(dep.pageId) !== dep.version)) {
      return { status: 'stale', message: m.app_summary_changed_during_generation() }
    }
    db.prepare('INSERT OR REPLACE INTO wiki_summaries VALUES(?,?,?,?,?,?)').run(
      projectId,
      pageId,
      initial.version,
      JSON.stringify(sentences),
      JSON.stringify(deps),
      Date.now()
    )
    return { status: 'ready', projectId, pageId, version: initial.version, sentences }
  })
}
