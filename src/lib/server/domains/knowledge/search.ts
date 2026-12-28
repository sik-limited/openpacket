import { m } from '#lib/paraglide/messages.js'
import { db, readProject, source } from '../../db'
import { reviewRecommendation } from '../matching/recommendation'
import { verifiedLinks } from '../matching/evidence'
import { retrieve, rankSuggestions } from '../../wiki'
import { bm25, snippet } from '../../lexical'
import { pageText } from '../../../karma/page-document'
import type { Article, Project } from '../../../types'
import { localEmbeddingProvider } from './local-embedding'
import { buildGraph, type Citation, type Scope, type Graph, type Selection } from '../memory/graph'
import { readEmbeddings, type Embeddings } from '../memory/vectors'
import { compose, searchFacets, type Candidate } from '../memory/compose'
import { dualRoleQuery } from '../../../domains/knowledge/experience.ts'
import { roleResults } from '../memory/roles.ts'
import { assess } from '../memory/assess'
import { dot } from './semantic-index'
import { Conflict } from '../../commands/errors'
import { readRevision } from './revision-read'

function citationInPage({ pageId: _pageId, version: _version, ...citation }: Citation) {
  return citation
}

export function projectGraph(project: Project, scope: Scope, current = project, selection?: Selection) {
  const row = db().prepare('SELECT wiki FROM versions WHERE version=?')
  return buildGraph(
    project,
    scope,
    (version) => {
      const value = row.get(version)
      if (!value) throw Error(m.app_wiki_source_missing())
      return JSON.parse(String(value.wiki)) as Article
    },
    (version) => pageText(source(version).html) ?? '',
    current,
    selection
  )
}

export function pageContext(project: Project, pageId: string, scope: Scope, current = project) {
  const graph = projectGraph(project, scope, current)
  const node = graph.nodes.get(pageId)
  if (!node) throw Error(m.app_slide_missing())
  return {
    revision: project.revision,
    currentRevision: current.revision !== project.revision ? current.revision : undefined,
    scope,
    pageId,
    version: node.version,
    title: node.article.title,
    topics: node.article.topics,
    citations: node.references.map(({ citation }) => citationInPage(citation)),
    related: graph.related(pageId)
  }
}

export function wiki(project: Project, scope: Scope, current = project) {
  const graph = projectGraph(project, scope, current)
  return {
    revision: project.revision,
    currentRevision: current.revision !== project.revision ? current.revision : undefined,
    scope,
    topics: Object.fromEntries([...graph.topics].map(([key, ids]) => [key, [...ids]])),
    pages: graph.articles.map(({ id, title }) => ({ id, title }))
  }
}

type Options = Selection & {
  atRevision?: number
  scope?: Scope
  experience?: 'design_and_development' | 'any'
  semantic?: boolean
  preferRecent?: boolean
  includeRelated?: boolean
  facets?: string[]
  citationLimit?: number
}

function evidenceCandidates(graph: Graph, query: string, embeddings?: Embeddings) {
  const refs = [...graph.nodes.values()].flatMap((node) => node.references.map(({ citation }) => citation))
  const docs: { id: string; citationId: string; text: string }[] = []
  for (const citation of refs)
    for (const field of [citation.quote ?? '', citation.claim])
      for (const text of field.slice(0, 100000).match(/[\s\S]{1,700}/gu) ?? [])
        docs.push({ id: String(docs.length), citationId: citation.id, text })
  const lexical = bm25(docs, query, docs.length)
  const scores = new Map<string, number>()
  for (const { id, score } of lexical) {
    const { citationId } = docs[Number(id)]
    if (!scores.has(citationId)) scores.set(citationId, score / lexical[0].score)
  }
  const candidates: Candidate[] = []
  for (const citation of refs) {
    const lexicalScore = scores.get(citation.id) ?? 0
    const vector = embeddings?.citations.get(citation.id)
    if (!lexicalScore && !vector) continue
    const semanticScore = vector && embeddings ? dot(vector, embeddings.target) : 0
    candidates.push({ citation, vector, relevance: Math.max(lexicalScore, semanticScore * 0.85) })
  }
  return candidates.sort(
    (a, b) =>
      b.relevance - a.relevance ||
      Number(!!b.citation.quote) - Number(!!a.citation.quote) ||
      a.citation.id.localeCompare(b.citation.id)
  )
}

function rank(graph: Graph, query: string, options: Options, evidence: Candidate[], embeddings?: Embeddings) {
  const { wanted, hits } = retrieve(graph.articles, query)
  if (options.preferRecent)
    hits.sort(
      (a, b) =>
        b.topics.length - a.topics.length ||
        b.lexical - a.lexical ||
        graph.nodes.get(b.id)!.version - graph.nodes.get(a.id)!.version
    )
  const text = new Map(hits.map((h) => [h.id, h]))
  const evidencePages = new Set(evidence.map(({ citation }) => citation.pageId))
  const scores = new Map<string, number>()
  const channels = new Map<string, string[]>()
  function add(ids: Iterable<string>, channel: string, weight: number) {
    let index = 0
    for (const id of ids) {
      scores.set(id, (scores.get(id) ?? 0) + weight / (61 + index++))
      channels.set(id, [...(channels.get(id) ?? []), channel])
    }
  }
  add(text.keys(), 'text', 1)
  add(evidencePages, 'evidence', 1.25)
  add(embeddings?.pages.keys() ?? [], 'semantic', 1)
  // The graph can suggest a page reached from a direct result without treating the relation as evidence.
  const linked = new Map<string, { from: string; via: string }>()
  if (options.includeRelated ?? true) {
    const seeds = [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!).slice(0, 8)
    for (const from of seeds)
      for (const link of graph.related(from)) {
        if (link.via !== 'topic' && !scores.has(link.pageId) && !linked.has(link.pageId))
          linked.set(link.pageId, { from, via: link.via })
      }
    add(linked.keys(), 'relation', 0.25)
  }
  return {
    wanted,
    hits: [...scores]
      .map(([id, score]) => {
        const { version, article } = graph.nodes.get(id)!
        const hit = text.get(id)
        return {
          id,
          title: article.title,
          version,
          topics: hit?.topics ?? [],
          links: article.topics,
          excerpt: hit?.excerpt ?? snippet(embeddings?.pages.get(id)?.text ?? article.body, query, 125),
          lexical: hit?.lexical ?? 0,
          score,
          channels: channels.get(id)!,
          relatedBy: linked.get(id)
        }
      })
      .sort(
        (a, b) =>
          Number(!!a.relatedBy) - Number(!!b.relatedBy) ||
          b.score - a.score ||
          (options.preferRecent ? b.version - a.version : 0) ||
          a.id.localeCompare(b.id)
      )
  }
}

function searchResults(
  graph: Graph,
  retrievalQuery: string,
  facets: string[],
  limit: number,
  options: Options,
  embeddings?: Embeddings
) {
  const evidence = evidenceCandidates(graph, retrievalQuery, embeddings)
  const { hits } = rank(graph, retrievalQuery, options, evidence, embeddings)
  const leading = new Set(hits.slice(0, limit).map(({ id }) => id))
  const { citations, coverage } = compose(
    facets.length === 1 ? evidence.filter(({ citation }) => leading.has(citation.pageId)) : evidence,
    facets,
    limit,
    options.citationLimit ?? Math.max(8, facets.length),
    embeddings?.target
  )
  const selected = new Map<string, typeof citations>()
  const selectedIds = new Set<string>()
  for (const citation of citations) {
    selectedIds.add(citation.id)
    const group = selected.get(citation.pageId) ?? []
    group.push(citation)
    selected.set(citation.pageId, group)
  }
  const byId = new Map(hits.map((hit) => [hit.id, hit]))
  const ids = facets.length === 1 ? leading : new Set([...selected.keys(), ...byId.keys()])
  return {
    hits: [...ids].slice(0, limit).map((id) => {
      const { excerpt, ...hit } = byId.get(id)!
      const references = selected.get(id) ?? []
      return {
        ...hit,
        excerpt: references.length ? undefined : excerpt,
        citations: references.map(citationInPage)
      }
    }),
    coverage,
    assessment: assess(graph, retrievalQuery, selectedIds, coverage)
  }
}

export async function searchMemory(projectId: string, query: string, limit = 20, options: Options = {}) {
  const scope = options.scope ?? 'public'
  const facets = searchFacets(query, options.facets)
  const retrievalQuery = options.facets ? [...facets, query].join('\n') : query
  const roles = options.experience
    ? options.experience === 'design_and_development'
    : !options.facets && dualRoleQuery(query)
  const provider = roles || options.semantic === false ? undefined : localEmbeddingProvider()
  let snapshot = readRevision(projectId, options.atRevision)
  let graph = projectGraph(snapshot.project, scope, snapshot.current, options)
  let embeddings: Embeddings | undefined
  let fallbackReason: 'source_changed' | 'embedding_unavailable' | undefined
  if (provider) {
    try {
      embeddings = await readEmbeddings(
        db(),
        projectId,
        snapshot.current.revision,
        scope,
        graph,
        retrievalQuery,
        provider,
        snapshot.project === snapshot.current && !options.pageIds && !options.caseId
      )
    } catch {
      fallbackReason = 'embedding_unavailable'
    }
  }
  // A model result is useful only if the graph that produced its inputs remains current.
  // Recheck after ranking as outside-process writes can race even synchronous work.
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = roles
      ? roleResults(graph, query, limit, (v) => pageText(source(v).html) ?? '', options.citationLimit)
      : searchResults(graph, retrievalQuery, facets, limit, options, embeddings)
    const current = readProject(projectId)
    if (current.revision === snapshot.current.revision && graph.filesUnchanged())
      return {
        revision: snapshot.project.revision,
        currentRevision: snapshot.newerRevision,
        scope,
        engine: embeddings ? 'local-embedding' : 'lexical',
        modelId: embeddings ? provider?.modelId : undefined,
        fallbackReason,
        ...result
      }
    snapshot = readRevision(projectId, options.atRevision)
    graph = projectGraph(snapshot.project, scope, snapshot.current, options)
    embeddings = undefined
    fallbackReason = 'source_changed'
  }
  throw new Conflict(m.app_db_new_changes(), snapshot.current.revision)
}

export async function matchJob(project: Project, job: string, limit: number) {
  const graph = projectGraph(project, 'public')
  const evidence = evidenceCandidates(graph, job)
  const suggestions = await rankSuggestions(
    graph.articles,
    job,
    limit,
    rank(graph, job, { includeRelated: false }, evidence)
  )
  const review = reviewRecommendation(
    project,
    job,
    limit,
    undefined,
    verifiedLinks(project, job, source),
    source,
    { suggestions: suggestions.order }
  )
  const order = review.plan.ok ? review.plan.order : []
  const gaps = review.assessment
    .filter((row) => row.proposedStatus !== 'included')
    .map((row) => row.requirement.text)
  const reasons = new Map(suggestions.evidence.map((item) => [item.id, item.reason]))
  const proofs = new Map<string, string>()
  for (const row of review.assessment) {
    for (const condition of row.conditions)
      if (condition.proposedPageId && condition.proof)
        proofs.set(condition.proposedPageId, condition.proof.quote)
    const explicit = row.explicitId && review.evidence[row.explicitId]
    if (explicit) proofs.set(explicit.pageId, explicit.quote)
  }
  const result = {
    revision: project.revision,
    order,
    engine: suggestions.engine,
    gaps,
    assessment: review.assessment,
    conflict: review.plan.ok ? undefined : review.plan.reason,
    evidence: order.map((id) => ({
      id,
      reason: proofs.get(id) ?? reasons.get(id) ?? review.titles[id] ?? ''
    }))
  }
  const current = readProject(project.id)
  if (current.revision !== project.revision || !graph.filesUnchanged())
    throw new Conflict(m.app_db_new_changes(), current.revision)
  return result
}
