import test from 'node:test'
import assert from 'node:assert/strict'
import { applyPageDocumentOperations as apply, createPageSource } from '../src/lib/karma/page-document.ts'
import { presentationContext } from '../src/lib/domains/sequences/template.ts'

test('style batches preserve selector order, repeated edits, offsets and untouched source', () => {
  const input = createPageSource({
    html: `<main><p id="a">A</p> <!-- preserve --> <img src='asset://abc'/><p id="b">B</p></main>`
  })
  const style = (selector, style) => ({ op: 'set_style', selector, style })
  const ops = [
    style('main > p:nth-child(3)', { translate: '12px 4px' }),
    style('main', { color: 'red' }),
    style('#a', { scale: '1.25' }),
    style('[style="scale: 1.25"]', { scale: '1.25' }),
    style('main > p:nth-of-type(2)', { translate: null }),
    { op: 'remove', selector: '#a' },
    style('main > p:nth-of-type(1)', { translate: '15px 2px' }),
    style('#b', { scale: '1.25' })
  ]
  let expected = input
  const results = ops.map((op, i) => {
    const result = apply(expected, [op])
    expected = result.document
    return { ...result.results[0], i }
  })
  const batch = apply(input, ops)
  assert.deepEqual(batch.document, expected)
  assert.deepEqual(batch.results, results)
  assert.equal(results[3].changed, false)
  assert.match(batch.document.html, /<!-- preserve --> <img src='asset:\/\/abc'\/>/)
  assert.throws(
    () => apply(input, [...ops, style('#a', { scale: '2' })]),
    (err) => err.operationIndex === ops.length && err.code === 'selector_not_found'
  )
})

test('numbering preserves an interior cover, duplicate and missing page checks', () => {
  const pages = ['a', 'b', 'c'].map((id) => ({ id, title: id, cover: id === 'b' }))
  assert.equal(presentationContext(pages, 'b').pageNumber, '')
  assert.equal(presentationContext(pages, 'b', true).pageNumber, '2')
  assert.deepEqual(
    presentationContext(pages, 'a', true).contents.map((item) => item.pageNumber),
    ['1', '3']
  )
  assert.throws(() => presentationContext([...pages, pages[2]], 'a'))
  assert.throws(() => presentationContext(pages, 'missing'))
})
