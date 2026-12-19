import test from 'node:test'
import assert from 'node:assert/strict'
import { ThumbnailCache } from '../src/lib/domains/board/thumbnail-cache.ts'
test('cache coalesces requests, limits concurrency, evicts offscreen and recovers from failure', async () => {
  const cache = new ThumbnailCache(4,1), disposed=[]
  let calls=0, finish
  const one=cache.load('one',()=>{calls++;return new Promise((resolve)=>finish=resolve)})
  const same=cache.load('one',()=>{throw Error('duplicate')})
  const failed=cache.load('bad',async()=>{throw Error('failed')})
  const last=cache.load('last',async()=>({value:'last',bytes:3}))
  await Promise.resolve(); assert.equal(calls,1); assert.equal(cache.inFlight,1)
  finish({value:'one',bytes:3}); assert.equal(await one,'one'); assert.equal(await same,'one')
  await assert.rejects(failed,/failed/); assert.equal(await last,'last')
  assert.ok(cache.bytes<=4); assert.equal(cache.get('one'),undefined); assert.equal(cache.get('last'),'last')
})
