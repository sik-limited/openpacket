import './korean-locale.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ThumbnailCache,jpegDimensions} from '../src/lib/domains/board/thumbnail-cache.ts'
const turn=()=>new Promise(resolve=>setImmediate(resolve))
test('reserves before decode, queues under budget, coalesces and prefers offscreen eviction',async()=>{
  const disposed=[],cache=new ThumbnailCache(12,4,value=>disposed.push(value)),finish=new Map(),starts=[]
  const load=(key)=>cache.load(key,async()=>{starts.push(key);assert.ok(cache.allocatedBytes<=12);return await new Promise(resolve=>finish.set(key,resolve))},6)
  const a=load('a'),same=load('a'),b=load('b'),c=load('c');await turn()
  assert.deepEqual(starts,['a','b']);assert.equal(cache.reservedBytes,12);assert.equal(cache.allocatedBytes,12);assert.equal(cache.inFlight,2)
  finish.get('a')({value:'a',bytes:6});assert.equal(await a,'a');assert.equal(await same,'a');await turn()
  assert.deepEqual(starts,['a','b','c']);assert.equal(cache.allocatedBytes,12);assert.ok(disposed.includes('a'))
  finish.get('b')({value:'b',bytes:6});finish.get('c')({value:'c',bytes:6});assert.equal(await b,'b');assert.equal(await c,'c');await turn()
  assert.equal(cache.bytes,12);assert.equal(cache.reservedBytes,0);cache.setVisible(['b'])
  const d=cache.load('d',async()=>({value:'d',bytes:6}),6);await d;assert.equal(cache.get('b'),'b');assert.equal(cache.get('c'),undefined);assert.ok(cache.allocatedBytes<=12)
})
test('failure and cancellation release reservations without leaking or allowing duplicate decodes',async()=>{
  const disposed=[],cache=new ThumbnailCache(10,3,value=>disposed.push(value));let settle,ran=false
  const active=cache.load('a',async()=>await new Promise(resolve=>{settle=resolve}),10);const queued=cache.load('b',async()=>{ran=true;return {value:'b',bytes:5}},5)
  await turn();cache.cancel('b');await assert.rejects(queued,/취소/);assert.equal(ran,false)
  cache.clear();await assert.rejects(active,/취소/);assert.equal(cache.reservedBytes,10)
  const next=cache.load('a',async()=>({value:'fresh',bytes:5}),5);await turn();assert.equal(cache.inFlight,1)
  settle({value:'abandoned',bytes:10});assert.equal(await next,'fresh');await turn();assert.ok(disposed.includes('abandoned'));assert.equal(cache.reservedBytes,0);assert.equal(cache.bytes,5)
  await assert.rejects(cache.load('bad',async()=>{throw Error('decode failed')},5),/decode failed/);await turn();assert.equal(cache.reservedBytes,0)
  await assert.rejects(cache.load('oversized-reservation',async()=>({value:'x',bytes:1}),11),/초과/)
  await assert.rejects(cache.load('unexpected',async()=>({value:'too large',bytes:6}),5),/초과/);await turn();assert.ok(disposed.includes('too large'));assert.ok(cache.allocatedBytes<=10)
})
test('JPEG dimensions are validated without decoding',()=>{
  const header=(w,h)=>new Uint8Array([0xff,0xd8,0xff,0xc0,0x00,0x0b,0x08,h>>8,h&255,w>>8,w&255,1,1,0x11,0])
  assert.deepEqual(jpegDimensions(header(480,270)),{width:480,height:270});assert.deepEqual(jpegDimensions(header(2000,1200)),{width:2000,height:1200})
  assert.throws(()=>jpegDimensions(new Uint8Array([0xff,0xd8,0xff,0xc0,0,20])),/잘렸/);assert.throws(()=>jpegDimensions(new Uint8Array([1,2,3,4])),/형식/)
})
