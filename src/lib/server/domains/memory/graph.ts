import { createHash } from 'node:crypto'
import type { Article, Project } from '../../../types'
import type { Evidence } from '../../../domains/knowledge/evidence'
import { redactLocalPaths } from '../../../domains/knowledge/redact.ts'
import { concepts } from '../../wiki'
import { m } from '#lib/paraglide/messages.js'
import { pageQuote, publicEvidenceBoundary } from '../knowledge/evidence-source.ts'
import { fileEvidenceAvailable } from '../knowledge/evidence-index.ts'

export type Scope = 'public' | 'editor'
type Link = { pageId: string; via: 'case' | 'requires' | 'companion' | 'topic'; topic?: string }
export type Citation = {
  id: string
  kind: Evidence['kind']
  claim: string
  pageId: string
  version: string
  sourceKind: Evidence['source']['kind']
  location?: { start: number; end: number }
  quote?: string
  caseId?: string
}
export type Reference = { citation: Citation; outcome?: Evidence['outcome'] }
type Node = { article: Article; version: number; references: Reference[]; cases: Set<string> }
export type Selection = { pageIds?: string[]; caseId?: string }

function caseHandle(caseId: string) {
  if (redactLocalPaths(caseId) === caseId && !caseId.startsWith('case:sha256:')) return caseId
  return 'case:sha256:' + createHash('sha256').update(caseId).digest('hex')
}

// Build only the authorized subgraph. Edges never grant access to additional pages.
export function buildGraph(
  project: Project,
  scope: Scope,
  read: (version: number) => Article,
  readSourceText: (version: number) => string,
  current = project,
  selection: Selection = {}
) {
  const nodes = new Map<string, Node>()
  const boundary = publicEvidenceBoundary(project, current)
  const selectionIds = selection.pageIds && new Set(selection.pageIds)
  const topics = new Map<string, Set<string>>(),
    cases = new Map<string, Set<string>>()
  const fileStates = new Map<string, boolean>()
  const sources = new Map<number, string>()
  const clean = scope === 'public' ? redactLocalPaths : (value: string) => value
  function connect(index: Map<string, Set<string>>, key: string, id: string) {
    if (!index.has(key)) index.set(key, new Set())
    index.get(key)!.add(id)
  }
  for (const card of project.pages) {
    if (card.archived || (selectionIds && !selectionIds.has(card.id))) continue
    if (scope === 'public' && !boundary.pages.has(card.id)) continue
    const raw = read(card.version)
    if (raw.id !== card.id) throw Error(m.app_summary_source_unverified())
    const title = clean(raw.title),
      body = clean(raw.body),
      notes = scope === 'editor' ? raw.notes : ''
    const article = {
      id: card.id,
      title,
      body,
      notes,
      topics: concepts([title, body, notes].join(' '), true)
    }
    nodes.set(card.id, { article, version: card.version, references: [], cases: new Set() })
  }
  for (const item of project.evidence ?? []) {
    const s = item.source,
      node = nodes.get(s.pageId)
    if (!node || String(node.version) !== s.version || !boundary.allows(item)) continue
    const outcome = item.kind === 'outcome' ? item.outcome : undefined
    const caseId = outcome?.caseId ? caseHandle(outcome.caseId) : undefined
    const citation: Citation = {
      id: item.id,
      kind: item.kind,
      claim: redactLocalPaths(item.claim),
      pageId: s.pageId,
      version: s.version,
      sourceKind: s.kind,
      caseId
    }
    if (s.kind === 'page') {
      // Offsets refer to the original text before path redaction.
      if (!sources.has(node.version)) sources.set(node.version, readSourceText(node.version))
      const quote = pageQuote(sources.get(node.version)!, s)
      if (!quote) continue
      citation.quote = redactLocalPaths(quote)
      citation.location = { start: s.start, end: s.end }
    } else {
      if (s.available !== true) continue
      if (s.kind === 'file') {
        if (!fileStates.has(s.path)) fileStates.set(s.path, fileEvidenceAvailable(s.path))
        if (!fileStates.get(s.path)) continue
      }
    }
    node.references.push({ citation, outcome })
    if (caseId) node.cases.add(caseId)
  }
  for (const [id, node] of nodes) {
    if (selection.caseId) {
      if (!node.cases.has(selection.caseId)) {
        nodes.delete(id)
        continue
      }
      node.references = node.references.filter(
        ({ citation }) => !citation.caseId || citation.caseId === selection.caseId
      )
      node.cases = new Set([selection.caseId])
    }
    for (const caseId of node.cases) connect(cases, caseId, id)
    const fromEvidence = node.references.flatMap(({ citation }) => concepts(citation.claim, true))
    node.article.topics = [...new Set([...node.article.topics, ...fromEvidence])]
    for (const topic of node.article.topics) connect(topics, topic, id)
  }
  function related(id: string, limit = 12) {
    const node = nodes.get(id),
      links = new Map<string, Link>()
    if (!node) throw Error(m.app_slide_missing())
    function add(ids: Iterable<string> | undefined, via: Link['via'], topic?: string) {
      for (const pageId of ids ?? []) {
        if (links.size >= limit) break
        if (pageId !== id && nodes.has(pageId) && !links.has(pageId))
          links.set(pageId, { pageId, via, topic })
      }
    }
    for (const key of node.cases) add(cases.get(key), 'case')
    add(project.dependencies?.[id]?.requires, 'requires')
    add(project.dependencies?.[id]?.companions, 'companion')
    for (const topic of node.article.topics) add(topics.get(topic), 'topic', topic)
    return [...links.values()]
  }
  return {
    nodes,
    topics,
    related,
    articles: [...nodes.values()].map((n) => n.article),
    filesUnchanged: () => [...fileStates].every(([path, present]) => fileEvidenceAvailable(path) === present)
  }
}
export type Graph = ReturnType<typeof buildGraph>
