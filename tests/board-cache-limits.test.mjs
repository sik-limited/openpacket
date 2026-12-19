import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ThumbnailCache } from '../src/lib/domains/board/thumbnail-cache.ts'

test('cache bounds decoded bytes, keeps visible items when possible, and cancels after clear', async () => {
  const disposed = [], cache = new ThumbnailCache(8, 2, (value) => disposed.push(value))
  await cache.load('a', async () => ({ value:'a', bytes:4 }),4)
  await cache.load('b', async () => ({ value:'b', bytes:4 }),4)
  cache.setVisible(['a'])
  await cache.load('c', async () => ({ value:'c', bytes:4 }),4)
  assert.equal(cache.bytes, 8); assert.equal(cache.get('a'), 'a'); assert.equal(cache.get('b'), undefined)
  let release
  const pending = cache.load('d', () => new Promise((resolve) => { release = resolve }),4)
  while (!release) await new Promise((resolve) => setImmediate(resolve)); cache.clear(); release({value:'d',bytes:4})
  await assert.rejects(pending); assert.equal(cache.bytes, 0); assert.ok(disposed.includes('d'))
  await assert.rejects(cache.load('huge', async () => ({value:'huge',bytes:9})))
  assert.equal(cache.bytes, 0); assert.ok(disposed.includes('huge'))
})
