import { test } from 'node:test'
import assert from 'node:assert/strict'
import ELK from 'elkjs'
import { elkLayout, layoutScope } from '../src/lib/domains/board/model/elk-layout.ts'

const engine = new ELK()
function fixture(count) {
  const pages = Array.from({ length: count }, (_, i) => ({ id: 'p' + i, x: -80, y: 180 }))
  return { pages, order: pages.map((p) => p.id).reverse() }
}
function moved(project, changes) {
  const byId = new Map(changes.map((pos) => [pos.pageId, pos]))
  return project.pages.map((c) => ({ ...c, ...byId.get(c.id) }))
}
function separated(cards) {
  for (let i = 0; i < cards.length; i++)
    for (let j = 0; j < i; j++)
      assert.ok(
        Math.abs(cards[i].x - cards[j].x) >= 294 || Math.abs(cards[i].y - cards[j].y) >= 196,
        cards[i].id + ' overlaps ' + cards[j].id
      )
}
test('ELK flows in a single line by default and wraps only at the specified count', async () => {
  const p = fixture(300)
  const before = JSON.stringify(p)
  const scope = layoutScope(p, new Set(p.order))
  const line = moved(p, await elkLayout(engine, scope, { mode: 'right', gap: 72 })).reverse()
  assert.equal(new Set(line.map((c) => c.y)).size, 1)
  assert.equal(line.at(-1).x - line[0].x, 299 * 366)
  const changes = await elkLayout(engine, scope, { mode: 'right', gap: 72, wrapEvery: 7 })
  const rows = moved(p, changes).reverse()
  separated(rows)
  for (const [i, card] of rows.entries()) {
    assert.equal(card.x, -80 + (i % 7) * 366)
    assert.equal(card.y, 180 + Math.floor(i / 7) * (196 + 72))
  }
  assert.equal(rows[0].x, -80)
  assert.equal(rows[1].x - rows[0].x, 366)
  for (let i = 1; i < rows.length; i++)
    assert.ok(rows[i].y > rows[i - 1].y || (rows[i].y === rows[i - 1].y && rows[i].x > rows[i - 1].x))
  const down = moved(p, await elkLayout(engine, scope, { mode: 'down', gap: 64, wrapEvery: 0 })).reverse()
  assert.equal(new Set(down.map((c) => c.x)).size, 1)
  assert.equal(down.at(-1).y - down[0].y, 299 * (196 + 64))
  assert.equal(JSON.stringify(p), before)
})
test('ELK removes overlaps without moving locked, hidden or unselected slides', async () => {
  const p = fixture(12)
  p.pages[0].locked = true
  p.pages[1].x = 350
  const scope = layoutScope(p, new Set(p.order.filter((id) => id !== 'p1')))
  const result = await elkLayout(engine, scope, { mode: 'free', gap: 48 })
  assert.ok(result.length)
  assert.ok(result.every((c) => !['p0', 'p1'].includes(c.pageId)))
  separated(moved(p, result))
})
test('a folded group keeps offsets, and is fixed when partially selected or locked', async () => {
  const p = fixture(6)
  p.pages[0].x = 340
  p.stacks = [{ id: 'g', name: 'group', pageIds: ['p0', 'p1'], collapsed: true }]
  const selection = new Set(p.order)
  const positions = await elkLayout(engine, layoutScope(p, selection), {
    mode: 'right',
    gap: 56,
    wrapEvery: 0
  })
  const after = moved(p, positions)
  assert.equal(after[0].x - after[1].x, 420)
  assert.equal(after[0].y - after[1].y, 0)
  separated(after)
  selection.delete('p0')
  assert.equal(layoutScope(p, selection).fixed.length, 2)
  selection.add('p0')
  p.pages[1].locked = true
  assert.equal(layoutScope(p, selection).fixed.length, 2)
})
