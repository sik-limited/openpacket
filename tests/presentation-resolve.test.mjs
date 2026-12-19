import './korean-locale.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolvePresentation } from '../src/lib/domains/sequences/presentation.ts'
test('resolves presentation-specific text, shared fields and page numbers without touching the source', () => {
  const p = {
    pages: [
      { id: 'cover', title: '표지', version: 1 },
      { id: 'result', title: '결과', version: 2 }
    ],
    order: ['cover', 'result']
  }
  const source = {
    title: '결과',
    notes: '',
    html: '<h1 data-element-id="company">원본</h1><span data-common-key="name">이름</span><span data-template="page-number">?</span><span data-template="total-pages">?</span>',
    css: '',
    js: 'const x = "<원본>"'
  }
  const original = structuredClone(source)
  const result = resolvePresentation(p, 'result', source, {
    overrides: { result: [{ elementId: 'company', sourceVersion: '2', text: 'A&B' }] },
    values: { name: { value: '<Kim>', version: '1' } },
    coverPageId: 'cover'
  })
  assert.match(result.html, /A&amp;B/)
  assert.match(result.html, /&lt;Kim&gt;/)
  assert.match(result.html, /data-template="page-number">1/)
  assert.match(result.html, /data-template="total-pages">1/)
  assert.equal(result.js, source.js)
  assert.deepEqual(source, original)
  assert.throws(
    () =>
      resolvePresentation(p, 'result', source, {
        overrides: { result: [{ elementId: 'company', sourceVersion: '1', text: 'stale' }] }
      }),
    /문구 충돌/
  )
})

test('presentation text on a shared-value element overrides that common value', () => {
  const project = { pages: [{ id: 'p', title: '연락처', version: 1 }], order: ['p'] }
  const source = {
    title: '연락처',
    notes: '',
    html: '<p data-element-id="contact" data-common-key="email">원문</p>',
    css: '',
    js: ''
  }
  const settings = {
    values: { email: { value: 'common@example.com', version: '1' } },
    overrides: { p: [{ elementId: 'contact', sourceVersion: '1', text: 'private@example.com' }] }
  }
  const result = resolvePresentation(project, 'p', source, settings)
  assert.match(result.html, /private@example.com/)
  assert.doesNotMatch(result.html, /common@example.com/)
})
