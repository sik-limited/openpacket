import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { command } from './commands.mjs'
import { checkMetricEvidence } from '../src/lib/server/domains/knowledge/metric-evidence.ts'
import { pageQuote, publicEvidenceBoundary } from '../src/lib/server/domains/knowledge/evidence-source.ts'
import { proposalImpact } from '../src/lib/server/domains/review/proposal-impact.ts'

const outcome = {
  caseId: 'checkout',
  metric: '전환율',
  value: 12,
  unit: '%',
  period: '2025',
  target: '고객',
  baseline: '전년'
}
const quote = '고객 전년 2025 전환율 12%'
const slide = (title, html) => ({ title, notes: '', html, css: '', js: '' })

test('metric verification requires a value and unit next to the cited metric and documentary context', () => {
  assert.equal(checkMetricEvidence('e', 'p', quote, outcome).ok, true)
  assert.deepEqual(checkMetricEvidence('e', 'p', '전환율 25%. 이탈률 12%', outcome), {
    ok: false,
    reason: 'value_not_in_quote'
  })
  assert.equal(checkMetricEvidence('e', 'p', '전환율 12%p', outcome).reason, 'unit_not_in_quote')
  assert.equal(checkMetricEvidence('e', 'p', '전환율 12%와 21%', outcome).reason, 'ambiguous_value')
  assert.equal(checkMetricEvidence('e', 'p', '전환율 12%', outcome).reason, 'context_not_in_quote')
})

test('historical public evidence boundary honors withdrawals and evidence replacement', () => {
  const source = { kind: 'page', pageId: 'p', version: '1', start: 0, end: quote.length }
  const item = { id: 'e', kind: 'outcome', source, outcome, claim: '성과', visibility: 'public' }
  const historical = { pages: [{ id: 'p', version: 1, visibility: 'public' }], evidence: [item] }
  const current = structuredClone(historical)
  current.pages[0].version = 2
  assert.equal(publicEvidenceBoundary(historical, current).allows(item), true)
  current.evidence[0].claim = '수정'
  assert.equal(publicEvidenceBoundary(historical, current).allows(item), false)
  current.pages[0].visibility = 'internal'
  assert.equal(publicEvidenceBoundary(historical, current).pages.has('p'), false)
  assert.equal(pageQuote(quote, source), quote)
  assert.equal(pageQuote(quote, { ...source, end: quote.length + 1 }), undefined)
})

test('proposal calculation compares per-presentation output and detects overrides invalidated by new versions', () => {
  const a = { id: 'a', title: 'Before', version: 1 }
  const b = { id: 'b', title: 'Other', version: 2 }
  const c = { id: 'c', title: 'Unused', version: 3 }
  const project = {
    pages: [a, b, c],
    order: ['a', 'b'],
    slideGroups: [
      {
        id: 'client',
        name: 'Client',
        order: ['a'],
        overrides: { a: [{ elementId: 'headline', sourceVersion: '1', text: 'Client headline' }] }
      }
    ]
  }
  const drafts = new Map([
    [1, slide('Before', '<p data-element-id="headline">Before</p>')],
    [2, slide('Other', '<p data-template="contents"></p>')],
    [3, slide('Unused', '<p>Unused</p>')]
  ])
  const result = proposalImpact(
    project,
    [
      {
        card: a,
        old: drafts.get(1),
        next: { ...drafts.get(1), title: 'After', css: 'p { color: red; }', js: 'void 0' }
      },
      { card: c, old: drafts.get(3), next: { ...drafts.get(3), notes: 'Draft note' } }
    ],
    (version) => drafts.get(version),
    [{ id: 'saved', pageIds: ['a'] }]
  )
  assert.deepEqual(result.unusedPageIds, ['c'])
  assert.deepEqual(result.unchangedSubmissions, ['saved'])
  const [base, client] = result.presentations
  assert.deepEqual(
    base.pages.map(({ pageId, changedFields }) => [pageId, changedFields]),
    [
      ['a', ['title', 'css', 'js']],
      ['b', ['html']]
    ]
  )
  assert.equal(client.pages[0].status, 'conflict')
  assert.equal(project.pages[0].version, 1)
})

test('historical commands replay an authorized snapshot and recommendation without changing current state', async (t) => {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  listener.close()
  const origin = 'http://127.0.0.1:' + port
  const dir = await mkdtemp(join(tmpdir(), 'openpacket-review-coverage-'))
  const env = {
    ...process.env,
    OPENPACKET_DATA: dir,
    OPENPACKET_SAMPLES: 'off',
    OPENPACKET_LLM: 'off',
    HOST: '127.0.0.1',
    PORT: String(port),
    ORIGIN: origin
  }
  delete env.OPENPACKET_ADMIN_TOKEN
  delete env.OPENPACKET_EDITOR_TOKEN
  delete env.OPENPACKET_EDITOR_PROJECTS
  const server = spawn(process.execPath, ['build'], { env, stdio: 'ignore' })
  t.after(async () => {
    server.kill()
    await rm(dir, { recursive: true, force: true })
  })
  for (let i = 0; i < 100; i++) {
    if ((await fetch(origin).catch(() => null))?.ok) break
    await delay(75)
  }
  let project = await command(origin, 'create_project', { title: 'Portfolio' })
  const projectId = project.id
  const call = (name, args = {}) => command(origin, name, { projectId, ...args })
  const edit = async (name, args) =>
    (project = await call(name, { expectedRevision: project.revision, ...args }))
  const cover = project.order[0]
  await edit('add_page', { title: '결제', html: '<p>' + quote + '</p>' })
  const a = project.pages.at(-1)
  await edit('add_page', { title: '결제', html: '<p>고객 전년 2025 전환율 21%</p>' })
  const b = project.pages.at(-1)
  for (const [page, caseId, value] of [
    [a, 'online', 12],
    [b, 'store', 21]
  ]) {
    await edit('set_page_visibility', { pageId: page.id, visibility: 'public' })
    await edit('save_page_evidence', {
      pageId: page.id,
      items: [
        {
          id: 'e-' + caseId,
          kind: 'outcome',
          claim: '결제 전환율',
          visibility: 'public',
          outcome: { ...outcome, caseId, value },
          source: {
            kind: 'page',
            pageId: page.id,
            version: String(page.version),
            start: 0,
            end: quote.length
          }
        }
      ]
    })
  }
  await edit('set_page_visibility', { pageId: cover, visibility: 'public' })
  await edit('save_sequence', { name: 'Target', order: [cover] })
  const sequenceId = project.slideGroups[0].id
  const requirements = [{ id: 'conversion', text: '전환율', kind: 'required' }]
  const job = 'Unstructured text'
  await edit('save_requirement_links', {
    job,
    requirements,
    links: [{ requirementId: 'conversion', evidenceId: 'e-online' }]
  })
  const atRevision = project.revision
  const baseQuery = { query: '결제 전환율', semantic: false, atRevision }
  const ambiguous = await call('search_memory', baseQuery)
  const issue = ambiguous.assessment.issues.find(({ kind }) => kind === 'ambiguous_case')
  assert.deepEqual(issue.cases.map(({ caseId }) => caseId).sort(), ['online', 'store'])
  const selected = await call('search_memory', { ...baseQuery, caseId: 'online' })
  assert.deepEqual(
    selected.hits.map(({ id }) => id),
    [a.id]
  )
  assert.equal(
    selected.assessment.issues.some(({ kind }) => kind === 'ambiguous_case'),
    false
  )
  assert.deepEqual(
    (await call('search_memory', { ...baseQuery, pageIds: [b.id] })).hits.map(({ id }) => id),
    [b.id]
  )

  await edit('patch_page', { pageId: a.id, operations: [{ op: 'set_text', selector: 'p', text: 'Updated' }] })
  const currentRevision = project.revision
  assert.match((await call('get_page', { atRevision, pageId: a.id })).html, /12%/)
  assert.equal((await call('get_page_evidence', { atRevision, pageId: a.id })).staleIds.length, 0)
  assert.equal((await call('check_project_claims', { atRevision, revision: currentRevision })).claimCount, 2)
  const recommendation = await call('review_recommendation', {
    atRevision,
    sequenceId,
    requirements,
    job,
    limit: 1
  })
  assert.equal(recommendation.sequenceId, sequenceId)
  assert.equal(recommendation.requirements[0].status, 'elsewhere')
  assert.equal(recommendation.requirements[0].proposedStatus, 'included')
  assert.equal(recommendation.evidence['e-online'].quote, quote)
  assert.equal(
    (await call('get_requirement_links', { atRevision, jobHash: recommendation.jobHash })).links.length,
    1
  )
  assert.equal((await call('get_project')).revision, currentRevision)

  await edit('set_page_visibility', { pageId: a.id, visibility: 'internal' })
  assert.deepEqual((await call('search_memory', { ...baseQuery, caseId: 'online' })).hits, [])
  const revoked = await call('review_recommendation', { atRevision, sequenceId, requirements, job, limit: 1 })
  assert.equal(revoked.requirements[0].status, 'insufficient')

  await edit('create_change_proposal', {
    changes: [
      {
        id: 'first-edit',
        pageId: a.id,
        expectedVersion: project.pages.find(({ id }) => id === a.id).version,
        dependsOn: [],
        operations: [{ op: 'set', part: 'js', text: 'void 0' }]
      },
      {
        id: 'second-edit',
        pageId: b.id,
        expectedVersion: b.version,
        dependsOn: ['first-edit'],
        operations: [{ op: 'set', part: 'css', text: 'p { color: red }' }]
      }
    ]
  })
  const proposalRevision = project.revision
  const impact = await call('preview_change_proposal', { proposalId: project.proposals.at(-1).id })
  assert.equal(impact.revision, proposalRevision)
  assert.deepEqual(
    impact.presentations[0].pages.map(({ pageId, changedFields }) => [pageId, changedFields]),
    [
      [a.id, ['js']],
      [b.id, ['css']]
    ]
  )
  assert.deepEqual(impact.presentations.find(({ id }) => id === sequenceId).pages, [])
  assert.equal((await call('get_project')).revision, proposalRevision)
})
