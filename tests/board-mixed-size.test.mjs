import assert from 'node:assert/strict'
import { test } from 'node:test'
import { artboardSize } from '../src/lib/page-format.ts'
import { layoutScope } from '../src/lib/domains/board/model/elk-layout.ts'
import { groupFrames } from '../src/lib/domains/board/model/group-frames.ts'
import { insertionAt, transferGroupPage } from '../src/lib/domains/board/model/group-transfer.ts'
import { selectionPositions } from '../src/lib/domains/board/model/selection-layout.ts'

const tall = { unit: 'px', width: 720, height: 1280 }
const wide = { unit: 'px', width: 1600, height: 400 }
const square = { unit: 'px', width: 800, height: 800 }
const card = (id, x, y, pageSize) => ({ id, x, y, pageSize })

test('group frames and drag insertion use actual right edges and centers', () => {
  const a = card('a', 0, 0, wide)
  const b = card('b', 350, 50, tall)
  const project = { type: 'portfolio' }
  const cards = new Map([
    [a.id, a],
    [b.id, b]
  ])
  const [frame] = groupFrames(
    [{ groups: [{ id: 'group' }], members: [a.id, b.id] }],
    (id) => cards.get(id),
    { x: 50, y: 80, zoom: 1, w: 1000, h: 1000, captionHeight: 0 },
    undefined,
    project
  )
  const size = artboardSize(project, b)
  assert.equal(frame.x + frame.width, Math.round(50 + b.x + size.width) + 10)
  assert.equal(frame.y + frame.height, Math.round(80 + b.y + size.height) + 10)
  assert.equal(insertionAt([a.id, b.id], [a, b], { x: b.x + size.width * 0.8, y: 150 }, false, project), 2)
})

test('alignment and distribution honor mixed-size edges and keep folded offsets', () => {
  const a = card('a', 0, 0, wide)
  const b = card('b', 450, 100, tall)
  const c = card('c', 850, 90, square)
  const folded = card('folded', b.x + 25, b.y + 10, wide)
  const project = { type: 'portfolio' }
  const cards = [a, b, c, folded]
  const stacks = [{ id: 'stack', collapsed: true, pageIds: [b.id, folded.id] }]
  for (const [action, axis, length] of [
    ['right', 'x', 'width'],
    ['bottom', 'y', 'height']
  ]) {
    const positions = selectionPositions(cards, stacks, action, project)
    const edges = positions
      .slice(0, 3)
      .map((position, i) => position[axis] + artboardSize(project, cards[i])[length])
    assert.ok(edges.every((edge) => Math.abs(edge - edges[0]) < 1e-7))
    assert.equal(positions[3].x - positions[1].x, 25)
    assert.equal(positions[3].y - positions[1].y, 10)
  }
  const [left, middle, right] = selectionPositions(cards, stacks, 'horizontal', project)
  const leftGap = middle.x - left.x - artboardSize(project, a).width
  const rightGap = right.x - middle.x - artboardSize(project, b).width
  assert.ok(Math.abs(leftGap - rightGap) <= 1)
})

test('ELK reserves each locked and folded artboard at its own dimensions', () => {
  const a = card('a', -20, 0, wide)
  const b = card('b', -40, 30, tall)
  const c = { ...card('c', 600, 90, square), locked: true }
  const project = {
    type: 'portfolio',
    pages: [a, b, c],
    order: [a.id, b.id, c.id],
    stacks: [{ id: 'stack', collapsed: true, pageIds: [a.id, b.id] }]
  }
  const scope = layoutScope(project, new Set(project.order))
  assert.equal(scope.fixed[0].width, artboardSize(project, c).width)
  assert.equal(scope.units[0].width, a.x + artboardSize(project, a).width - b.x)
  assert.equal(scope.units[0].height, b.y + Math.ceil(artboardSize(project, b).height) + 30 - a.y)
})

test('group transfer keeps the original gap when adding an artboard of a different width', () => {
  const a = card('a', 0, 0, tall)
  const b = card('b', artboardSize({}, a).width + 72, 0, wide)
  const c = card('c', 0, 400, square)
  const project = {
    id: 'project',
    pages: [a, b, c],
    order: [a.id, b.id],
    slideGroups: [{ id: 'group', name: 'group', job: '', order: [a.id, b.id] }]
  }
  const next = transferGroupPage(project, { pageId: c.id, targetGroupId: 'group', index: 1 })
  const moved = next.pages.find((page) => page.id === c.id)
  const last = next.pages.find((page) => page.id === b.id)
  assert.deepEqual(next.order, [a.id, c.id, b.id])
  assert.equal(moved.x, a.x + artboardSize(project, a).width + 72)
  assert.equal(last.x, moved.x + artboardSize(project, c).width + 72)
})
