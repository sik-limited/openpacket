import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectionPositions } from '../src/lib/domains/board/model/selection-layout.ts'

test('aligns collapsed stacks as rigid units and distributes their representatives', () => {
  const cards = [
    { id: 'a', x: 0, y: 10 },
    { id: 'b', x: 20, y: 30 },
    { id: 'c', x: 120, y: 60 },
    { id: 'd', x: 400, y: 80 }
  ]
  const stacks = [{ id: 's', pageIds: ['a', 'b'], collapsed: true }]
  const aligned = selectionPositions(cards, stacks, 'top')
  assert.deepEqual(
    aligned.map((p) => p.y),
    [10, 30, 10, 10]
  )
  const spaced = selectionPositions(cards, stacks, 'horizontal')
  assert.deepEqual(
    spaced.map((p) => p.x),
    [0, 20, 200, 400]
  )
  assert.equal(cards[2].x, 120)
})
test('does not move locked selections or distribute fewer than three units', () => {
  assert.deepEqual(
    selectionPositions(
      [
        { id: 'a', x: 1, y: 2, locked: true },
        { id: 'b', x: 3, y: 4 }
      ],
      [],
      'left'
    ),
    []
  )
  assert.deepEqual(
    selectionPositions(
      [
        { id: 'a', x: 1, y: 2 },
        { id: 'b', x: 3, y: 4 }
      ],
      [],
      'vertical'
    ),
    []
  )
})
