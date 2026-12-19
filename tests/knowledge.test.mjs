import test from 'node:test'
import assert from 'node:assert/strict'
import { visibility, validatePublicSelection, publicEvidence } from '../src/lib/domains/knowledge/evidence.ts'
import { implies } from '../src/lib/domains/knowledge/ontology.ts'
import { invalidatedSummaries, summaryIsCurrent } from '../src/lib/domains/knowledge/invalidate.ts'
import { checkFileEvidence } from '../src/lib/server/domains/knowledge/evidence-index.ts'

test('public output requires explicit classification for both pages and evidence', () => {
  const pages = [{ id: 'a', visibility: 'public' }, { id: 'b', visibility: 'internal' }, { id: 'c' }]
  assert.equal(visibility(), 'review')
  assert.deepEqual(validatePublicSelection(pages), { ok: false, blocked: [{ id: 'b', visibility: 'internal' }, { id: 'c', visibility: 'review' }] })
  const source = { kind: 'file', pageId: 'a', version: '1', path: '/secret/private.txt' }
  const result = publicEvidence([
    { id: '1', claim: 'public claim', kind: 'outcome', source, visibility: 'public' },
    { id: '2', claim: 'secret claim', kind: 'outcome', source, visibility: 'internal' },
    { id: '3', claim: 'unclassified', kind: 'outcome', source },
    { id: '4', claim: 'secret page', kind: 'outcome', source: { ...source, pageId: 'b' }, visibility: 'public' }
  ], pages)
  assert.deepEqual(result.map((e) => e.id), ['1'])
  assert.doesNotMatch(JSON.stringify(result), /secret|private\.txt/)
})

test('ontology relations are directional', () => {
  assert.equal(implies('React', '프론트엔드'), true)
  assert.equal(implies('프론트엔드', 'React'), false)
})

test('missing file is marked unavailable at the check time', async () => {
  const item = { id: '1', claim: 'x', kind: 'case', source: { kind: 'file', pageId: 'a', version: '1', path: '/a/nonexistent/evidence' } }
  const checked = await checkFileEvidence(item, new Date('2025-01-01T00:00:00Z'))
  assert.equal(checked.source.available, false)
  assert.equal(checked.source.checkedAt, '2025-01-01T00:00:00.000Z')
})

test('only dependent summaries invalidate and stale or untraceable summaries cannot commit', () => {
  const source = { pageId: 'a', version: '1' }
  const summary = { id: 'one', sources: [source], sentences: [{ text: 'role', sources: [{ ...source, start: 0, end: 4 }] }] }
  const other = { ...summary, id: 'two', sources: [{ pageId: 'b', version: '1' }] }
  assert.deepEqual(invalidatedSummaries([summary, other], ['a']), ['one'])
  assert.equal(summaryIsCurrent(summary, { a: '1' }), true)
  assert.equal(summaryIsCurrent(summary, { a: '2' }), false)
  assert.equal(summaryIsCurrent({ ...summary, sentences: [{ text: 'invented', sources: [] }] }, { a: '1' }), false)
})
