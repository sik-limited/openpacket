import { test } from 'node:test'
import assert from 'node:assert/strict'
import ELK from 'elkjs'
import { elkLayout, layoutScope, groupLayoutScope, selectionLayoutScope } from '../src/lib/domains/board/model/elk-layout.ts'
import { artboardSize } from '../src/lib/page-format.ts'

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

test('adjacent slide groups start at the same x and follow presentation order in separate rows', async () => {
  const p = fixture(8)
  const [intro, a, b, c, d, e, outro, last] = p.order
  p.slideGroups = [
    { id: 'second', order: [e, d] },
    { id: 'first', order: [a, b, c] }
  ]
  p.pages.find((page) => page.id === b).pageSize = { unit: 'px', width: 800, height: 800 }
  const before = JSON.stringify(p)
  const selected = new Set(p.order)
  const options = { mode: 'right', gap: 72 }
  const changes = await elkLayout(engine, layoutScope(p, selected), options)
  const placed = moved(p, changes)
  const at = (id) => placed.find((card) => card.id === id)
  const right = (id) => at(id).x + artboardSize(p, at(id)).width
  assert.equal(at(a).x, right(intro) + 72)
  assert.equal(at(a).x, at(d).x)
  assert.equal(at(intro).y, at(a).y)
  assert.equal(at(b).x, right(a) + 72)
  assert.equal(at(c).x - 72, Math.ceil(right(b)))
  assert.equal(at(e).x, right(d) + 72)
  assert.ok(at(d).y > at(a).y + artboardSize(p, at(a)).height)
  assert.equal(at(outro).x, right(c) + 72)
  assert.equal(at(last).x, right(outro) + 72)
  assert.ok(at(outro).y > at(a).y && at(outro).y < at(d).y)
  assert.equal(JSON.stringify(p), before)
  assert.deepEqual(await elkLayout(engine, layoutScope({ ...p, pages: placed }, selected), options), [])
})

test('explicit wrapping and an incomplete group keep the existing slide-by-slide layout', async () => {
  const p = fixture(7)
  const [intro, a, b, c, d, e] = p.order
  p.slideGroups = [
    { id: 'first', order: [a, b, c] },
    { id: 'second', order: [d, e] }
  ]
  const selected = new Set(p.order)
  const wrapped = await elkLayout(engine, layoutScope(p, selected), { mode: 'right', gap: 72, wrapEvery: 3 })
  const rows = moved(p, wrapped).reverse()
  assert.equal(rows[0].x, rows[3].x)
  assert.equal(rows[0].y, rows[2].y)
  assert.equal(rows[3].y, rows[5].y)
  assert.ok(rows[3].y > rows[2].y)

  const locked = p.pages.find((page) => page.id === b)
  locked.locked = true
  const changes = await elkLayout(engine, layoutScope(p, selected), { mode: 'right', gap: 72 })
  const after = moved(p, changes)
  assert.ok(!changes.some((position) => position.pageId === b))
  assert.equal(new Set(after.map((card) => card.y)).size, 1)
  assert.ok(after.find((card) => card.id === d).x > after.find((card) => card.id === intro).x)
})

test('board-only links fan out from independent intro rows without extending the active deck', async () => {
  const p = fixture(9)
  p.order = ['p0', 'p1']
  p.activeGroupId = 'a'
  p.slideGroups = [
    { id: 'a', name: 'A', order: p.order, nextGroupIds: ['c', 'd'] },
    { id: 'b', name: 'B', order: ['p2', 'p3'], nextGroupIds: ['c'] },
    { id: 'c', name: 'C', order: ['p4', 'p5'] },
    { id: 'd', name: 'D', order: ['p6', 'p7'] }
  ]
  const all = new Set(p.pages.map((c) => c.id))
  const scope = layoutScope(p, all)
  assert.deepEqual(
    scope.edges.filter((e) => e.from === 'p1').map((e) => e.to),
    ['p4', 'p6']
  )
  assert.ok(scope.edges.some((e) => e.from === 'p3' && e.to === 'p4' && !e.active))
  const options = { mode: 'right', gap: 72 }
  const pages = moved(p, await elkLayout(engine, scope, options))
  separated(pages)
  assert.equal(pages[1].x, pages[3].x)
  assert.equal(pages[4].x, pages[6].x)
  assert.ok(pages[4].x > pages[1].x + 500)
  assert.deepEqual(await elkLayout(engine, layoutScope({ ...p, pages }, all), options), [])
  assert.deepEqual(p.order, ['p0', 'p1'])
  assert.equal(layoutScope(p, new Set(p.order)).linked, undefined)
})

test('local layout uses exact group memberships and preserves shared covers and collapsed stacks', () => {
  const project = fixture(9)
  project.slideGroups = [
    { id: 'a', order: ['p0', 'p1', 'p3', 'p2', 'p4'] },
    { id: 'b', order: ['p0', 'p1', 'p5', 'p6'] }
  ]
  const selected = (...ids) => selectionLayoutScope(project, new Set(ids))
  const order = (scope) => scope.units.map((unit) => unit.id)
  assert.deepEqual(order(selected('p7', 'p8')), ['p8', 'p7'])
  assert.deepEqual(order(selected('p2', 'p3')), ['p3', 'p2'])
  assert.deepEqual(order(selected('p0', 'p1')), ['p0', 'p1'])
  assert.equal(selected('p0', 'p2'), undefined)
  assert.equal(selected('p4', 'p5'), undefined)
  assert.equal(selected('p4', 'p8'), undefined)
  assert.deepEqual(order(groupLayoutScope(project, 'a')), ['p3', 'p2', 'p4'])
  assert.deepEqual(order(groupLayoutScope(project, 'b')), ['p5', 'p6'])
  project.pages[4].locked = true
  assert.deepEqual(order(groupLayoutScope(project, 'a')), ['p3', 'p2'])
  project.stacks = [{ collapsed: true, pageIds: ['p3', 'p7'] }]
  assert.equal(groupLayoutScope(project, 'a'), undefined)
})
