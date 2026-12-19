import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initializeMemory, readEmbeddings } from '../src/lib/server/domains/memory/vectors.ts'
import { compose, searchFacets } from '../src/lib/server/domains/memory/compose.ts'
import { assess } from '../src/lib/server/domains/memory/assess.ts'
import { unitVector } from '../src/lib/server/domains/knowledge/semantic-index.ts'

function citation(id, pageId, quote, claim = quote ?? '') {
  return { id, pageId, quote, claim, version: '1', kind: 'outcome', sourceKind: quote ? 'page' : 'url' }
}

function page(title, body, references = []) {
  return {
    article: { title, body, notes: '' },
    references: references.map((ref) => ({
      ...ref,
      citation: { ...ref.citation, caseId: ref.outcome?.caseId }
    }))
  }
}

function graph(pages) {
  return { nodes: new Map(Object.entries(pages)), filesUnchanged: () => true }
}

test('lexical pursuit selects complementary quotes on the same page within the budget', () => {
  const terms = searchFacets('구현 역할과 전환율 수치')
  assert.deepEqual(terms, ['구현 역할', '전환율 수치'])
  const result = compose(
    [
      { relevance: 1, citation: citation('role', 'page', '구현 역할은 결제 화면 개발이다.') },
      { relevance: 0.99, citation: citation('copy', 'copy', '구현  역할은 결제 화면 개발이다.') },
      { relevance: 0.98, citation: citation('repeat', 'page', '구현 역할은 결제 화면을 만드는 일이다.') },
      { relevance: 0.75, citation: citation('result', 'page', '전환율 수치는 12%다.') }
    ],
    terms,
    1,
    2
  )
  assert.deepEqual(
    result.citations.map(({ id }) => id),
    ['role', 'result']
  )
  assert.deepEqual(
    result.coverage.map(({ citationIds }) => citationIds),
    [['role'], ['result']]
  )

  const distinct = compose(
    [
      { relevance: 1, citation: citation('role', 'page', '구현 역할은 결제 화면 개발이다.') },
      { relevance: 0.99, citation: citation('copy', 'copy', '구현  역할은 결제 화면 개발이다.') }
    ],
    terms,
    3,
    3
  )
  assert.deepEqual(
    distinct.citations.map(({ id }) => id),
    ['role']
  )
})

test('residual selects a weaker complementary embedding and reports unmatched lexical facets', () => {
  const result = compose(
    [
      { relevance: 1, vector: [1, 0], citation: citation('lead', 'a', 'first source') },
      { relevance: 0.98, vector: [1, 0], citation: citation('same-axis', 'b', 'second source') },
      { relevance: 0.64, vector: [0, 1], citation: citation('other-axis', 'c', 'third source') }
    ],
    ['구현 역할', '측정 기간'],
    2,
    2,
    unitVector([1, 0.7])
  )
  assert.deepEqual(
    result.citations.map(({ id }) => id),
    ['lead', 'other-axis']
  )
  assert.deepEqual(
    result.coverage.map(({ citationIds }) => citationIds),
    [[], []]
  )
})

test('available references and partial text matches leave a facet unverified', () => {
  const result = compose(
    [
      { relevance: 1, vector: [1, 0], citation: citation('link', 'a', undefined, '측정 기간은 8월') },
      { relevance: 0.65, citation: citation('quote', 'b', '측정 결과는 정확함') }
    ],
    ['측정 기간'],
    2,
    2,
    [1, 0]
  )
  assert.deepEqual(result.coverage[0].citationIds, [])
  assert.equal(assess(graph({}), '측정 기간', new Set(), result.coverage).status, 'insufficient_evidence')
})

test('DISCERN checks comparable numeric quotes, distinguishes differing contexts and surfaces same-name cases', () => {
  const outcome = {
    caseId: 'checkout',
    metric: '전환율',
    value: 12,
    unit: '%',
    period: '2026-01',
    target: '전체 결제',
    baseline: '구버전'
  }
  const state = graph({
    a: page('결제', '', [
      { citation: citation('first', 'a', '전체 결제 구버전 2026-01 전환율 12%'), outcome }
    ]),
    b: page('결제', '', [
      {
        citation: citation('other-case', 'b', '2026-01 전환율 99%'),
        outcome: { ...outcome, caseId: 'mobile', value: 99 }
      }
    ]),
    c: page('결제 실험 이력', '', [
      {
        citation: citation('conflict', 'c', '전체 결제 구버전 2026-01 전환율 18%'),
        outcome: { ...outcome, value: 18 }
      }
    ]),
    d: page('월간 결과', '', [
      {
        citation: citation('later', 'd', '전체 결제 구버전 2026-02 전환율 11%'),
        outcome: { ...outcome, value: 11, period: '2026-02' }
      }
    ]),
    e: page('입력 오류', '', [
      {
        citation: citation('ungrounded', 'e', '전체 결제 구버전 2026-01 전환율 21%. 다른 지표 1%'),
        outcome: { ...outcome, value: 1 }
      }
    ])
  })
  const result = assess(state, '결제 전환율', new Set(['first']), [{ citationIds: ['first'] }])
  assert.equal(result.status, 'needs_clarification')
  assert.deepEqual(
    result.issues.map((issue) => [
      issue.kind,
      issue.kind === 'ambiguous_case'
        ? issue.cases.flatMap(({ citationIds }) => citationIds)
        : issue.citationIds
    ]),
    [
      ['ambiguous_case', ['first', 'other-case']],
      ['conflicting_outcomes', ['first', 'conflict']],
      ['measurement_context_unresolved', ['first', 'later', 'conflict']]
    ]
  )
})

test('production vectors reuse only selected project, scope, model and content and reject old completions', async (t) => {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  sql.exec(
    "CREATE TABLE projects(id TEXT PRIMARY KEY, revision INTEGER); INSERT INTO projects VALUES('p', 1), ('other', 1)"
  )
  initializeMemory(sql)
  const chart = citation('chart', 'a', '전환율 12%')
  const publicGraph = graph({ a: page('성능 최적화', '결제 속도 개선', [{ citation: chart }]) })
  const editorGraph = graph({
    a: page('성능 최적화', '결제 속도 개선'),
    b: page('secret', 'private material')
  })
  const calls = []
  const model = {
    modelId: 'fixture',
    embed: async (texts) => {
      calls.push(texts)
      return texts.map((text) => (text === '빠른 화면' || text === '성능 최적화' ? [1, 0] : [0.3, 0.9]))
    }
  }
  const search = (scope, input, provider = model, revision = 1) =>
    readEmbeddings(sql, 'p', revision, scope, input, '빠른 화면', provider)
  const result = await search('public', publicGraph)
  assert.equal(result.pages.get('a').text, '성능 최적화')
  assert.ok(result.citations.has('chart'))
  assert.equal(calls.length, 2)
  await search('public', publicGraph)
  assert.equal(calls.length, 3)
  await search('editor', editorGraph)
  assert.equal(calls.length, 5)
  assert.ok(calls.at(-1).includes('private material'))
  assert.ok(!(await search('public', publicGraph)).pages.has('b'))
  await search('public', publicGraph, { ...model, modelId: 'new-model' })
  assert.equal(
    sql.prepare("SELECT count(*) AS n FROM memory_vectors WHERE scope='public' AND model='fixture'").get().n,
    0
  )

  let finish
  const pending = search('public', publicGraph, {
    modelId: 'slow',
    embed: () =>
      new Promise((resolve) => {
        finish = resolve
      })
  })
  sql.exec("UPDATE projects SET revision=2 WHERE id='p'")
  finish([[1, 0]])
  await assert.rejects(pending, /Stale source/)
  assert.equal(sql.prepare("SELECT count(*) AS n FROM memory_vectors WHERE model='slow'").get().n, 0)
})
