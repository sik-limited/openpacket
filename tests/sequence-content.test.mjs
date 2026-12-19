import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveContent, removeOverride } from '../src/lib/domains/sequences/content.ts'
test('overrides are escaped, isolated, reversible, and version checked', () => {
  const html = '<h1 data-element-id="title">Original</h1><p data-element-id="contact">old</p>'
  const override = { elementId:'title', sourceVersion:'v1', text:'<img src=x> & hello' }
  assert.equal(resolveContent(html,'v1',[override]).html,'<h1 data-element-id="title">&lt;img src=x&gt; &amp; hello</h1><p data-element-id="contact">old</p>')
  assert.equal(resolveContent(html,'v1',[]).html,html)
  assert.deepEqual(removeOverride([override],'title'),[])
  assert.equal(resolveContent(html,'v2',[override]).conflicts[0].reason,'stale')
  assert.equal(resolveContent(html,'v1',[{...override,elementId:'missing'}]).conflicts[0].reason,'missing')
  assert.equal(resolveContent(html+html,'v1',[override]).conflicts[0].reason,'ambiguous')
})
