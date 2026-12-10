import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arrangeUnlocked } from '../src/lib/domains/board/model/layout.ts'

const intersects = (a,b) => a.x < b.x + 320 && a.x + 320 > b.x && a.y < b.y + 195 && a.y + 195 > b.y

test('locked cards keep coordinates and unlocked cards avoid them in presentation order', () => {
  const cards = [{id:'a',x:55,y:30,locked:true},{id:'b',x:4,y:5,pinned:true},{id:'c',x:750,y:0,locked:true},{id:'d',x:9,y:9},{id:'e',x:0,y:0}]
  const order = ['e','a','d','c','b'], before = JSON.stringify({cards,order})
  const arranged = arrangeUnlocked(cards, order)
  assert.equal(JSON.stringify({cards,order}), before)
  assert.deepEqual([arranged[0].x,arranged[0].y,arranged[2].x,arranged[2].y], [55,30,750,0])
  for (let i=0; i<arranged.length; i++) for (let j=i+1; j<arranged.length; j++) assert.equal(intersects(arranged[i],arranged[j]), false)
  const slots = ['e','d','b'].map(id => { const c=arranged.find(x=>x.id===id); return c.y*10000+c.x })
  assert.ok(slots[0] < slots[1] && slots[1] < slots[2])
  assert.notDeepEqual([arranged[1].x,arranged[1].y], [4,5])
})
test('unlocking puts card back in automatic arrangement without changing IDs', () => {
  const cards = [{id:'a',x:-20,y:20,locked:true},{id:'b',x:0,y:0}]
  const locked = arrangeUnlocked(cards, ['a','b'])
  const unlocked = arrangeUnlocked(locked.map(c=>({...c,locked:false})), ['a','b'])
  assert.deepEqual(unlocked.map(c=>c.id), ['a','b']); assert.deepEqual([unlocked[0].x,unlocked[0].y], [0,0]); assert.equal(intersects(unlocked[0],unlocked[1]),false)
})
test('validates configuration and preserves pre-existing locked overlap', () => {
  assert.throws(() => arrangeUnlocked([{id:'a',x:0,y:0},{id:'a',x:1,y:1}], []))
  assert.throws(() => arrangeUnlocked([], [], { columns:0 }))
  const cards = [{id:'a',x:0,y:0,locked:true},{id:'b',x:0,y:0,locked:true},{id:'c',x:0,y:0}]
  const result = arrangeUnlocked(cards, [])
  assert.deepEqual(result.slice(0,2), cards.slice(0,2)); assert.equal(intersects(result[0],result[2]), false)
})
