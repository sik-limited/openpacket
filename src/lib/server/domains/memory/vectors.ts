import { transaction } from '../../transaction.ts'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { dot, unitVector, type LocalEmbeddingProvider } from '../knowledge/semantic-index.ts'
import type { Graph, Scope } from './graph.ts'

export type Embeddings = {
  target: number[]
  pages: Map<string, { score: number; text: string }>
  citations: Map<string, number[]>
}

export function initializeMemory(sql: DatabaseSync) {
  sql.exec(`CREATE TABLE IF NOT EXISTS memory_vectors(
    project TEXT NOT NULL, scope TEXT NOT NULL, model TEXT NOT NULL,
    hash TEXT NOT NULL, vector BLOB NOT NULL,
    PRIMARY KEY(project,scope,model,hash)) WITHOUT ROWID`)
}

function collectDocuments(graph: Graph) {
  const documents = new Map<string, { text: string; pages: Set<string>; citations: Set<string> }>()
  for (const [pageId, { article, references }] of graph.nodes) {
    function add(text: string, citationId?: string) {
      if (!text.trim()) return
      const key = createHash('sha256').update(text).digest('hex')
      let document = documents.get(key)
      if (!document) {
        document = { text, pages: new Set(), citations: new Set() }
        documents.set(key, document)
      }
      document.pages.add(pageId)
      if (citationId) document.citations.add(citationId)
      if (documents.size > 50000) throw Error('Index limit exceeded')
    }
    for (const field of [article.title, article.body, article.notes])
      for (const chunk of field.slice(0, 100000).match(/[\s\S]{1,700}/gu) ?? []) add(chunk)
    for (const { citation } of references) {
      const text = citation.quote ?? citation.claim
      for (const chunk of text.slice(0, 100000).match(/[\s\S]{1,700}/gu) ?? []) add(chunk, citation.id)
    }
  }
  return documents
}

export async function readEmbeddings(
  sql: DatabaseSync,
  project: string,
  revision: number,
  scope: Scope,
  graph: Graph,
  query: string,
  provider: LocalEmbeddingProvider,
  refreshCache = true
): Promise<Embeddings | undefined> {
  // The cache stores text vectors only. Membership always comes from the authorized graph.
  const documents = collectDocuments(graph)
  const model = provider.modelId
  const existing = sql.prepare(
    'SELECT hash,vector FROM memory_vectors WHERE project=? AND scope=? AND model=?'
  )
  const vectors = new Map<string, number[]>()
  for (const row of existing.iterate(project, scope, model)) {
    const bytes = row.vector as Uint8Array
    if (!documents.has(String(row.hash)) || bytes.length % 4 !== 0) continue
    const vector = unitVector(Array.from(new Float32Array(bytes.slice().buffer)))
    if (vector) vectors.set(String(row.hash), vector)
  }
  const current = () =>
    sql.prepare('SELECT revision FROM projects WHERE id=?').get(project)?.revision === revision &&
    graph.filesUnchanged()

  const targetBatch = documents.size ? await provider.embed([query]) : []
  const target = targetBatch.length === 1 ? unitVector(targetBatch[0]) : undefined
  if (documents.size && !target) throw Error('Invalid query vector')
  const missing = [...documents.keys()].filter((key) => vectors.get(key)?.length !== target?.length)
  for (let i = 0; i < missing.length; i += 128) {
    if (!current()) throw Error('Stale source')
    const keys = missing.slice(i, i + 128)
    const batch = await provider.embed(keys.map((key) => documents.get(key)!.text))
    const units = batch.map(unitVector)
    if (units.length !== keys.length || units.some((vector) => !vector || vector.length !== target?.length))
      throw Error('Invalid embedding batch')
    keys.forEach((key, j) => vectors.set(key, units[j]!))
  }

  if (refreshCache) transaction(sql, () => {
    if (!current()) throw Error('Stale source')
    sql
      .prepare('DELETE FROM memory_vectors WHERE project=? AND scope=? AND model<>?')
      .run(project, scope, model)
    const remove = sql.prepare(
      'DELETE FROM memory_vectors WHERE project=? AND scope=? AND model=? AND hash=?'
    )
    for (const row of existing.all(project, scope, model))
      if (!documents.has(String(row.hash))) remove.run(project, scope, model, String(row.hash))
    const save = sql.prepare('INSERT OR REPLACE INTO memory_vectors VALUES(?,?,?,?,?)')
    for (const key of missing) {
      const bytes = new Uint8Array(new Float32Array(vectors.get(key)!).buffer)
      save.run(project, scope, model, key, bytes)
    }
  })

  if (!target) return undefined
  const pages: Embeddings['pages'] = new Map()
  const citationMatches = new Map<string, { score: number; vector: number[] }>()
  for (const [key, { text, pages: owners, citations }] of documents) {
    const vector = vectors.get(key)!
    const score = dot(target, vector)
    if (score <= 0) continue
    for (const id of owners) if ((pages.get(id)?.score ?? 0) < score) pages.set(id, { score, text })
    for (const id of citations)
      if ((citationMatches.get(id)?.score ?? 0) < score) citationMatches.set(id, { score, vector })
  }
  return {
    target,
    pages: new Map(
      [...pages].sort(([a, first], [b, second]) => second.score - first.score || a.localeCompare(b))
    ),
    citations: new Map([...citationMatches].map(([id, match]) => [id, match.vector]))
  }
}
