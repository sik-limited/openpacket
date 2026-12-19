import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initializeAssets, putAsset, getAsset, listAssets } from '../src/lib/server/domains/library/assets.ts'
import { setVersionAssets, versionAssets } from '../src/lib/server/domains/library/asset-refs.ts'
const png = Uint8Array.from([137,80,78,71,13,10,26,10,1])
function setup() { const db = new DatabaseSync(':memory:'); db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES('p'),('q'); CREATE TABLE versions(version INTEGER PRIMARY KEY)"); initializeAssets(db); return db }
test('deduplicates bytes and preserves immutable references to twenty page versions', () => {
  const db = setup(), a = putAsset(db, 'p', '../picture.png', png)
  assert.equal(a.name, '.._picture.png')
  assert.deepEqual(putAsset(db, 'p', 'duplicate.png', png), a)
  assert.equal(listAssets(db, 'p').length, 1)
  for (let i = 1; i <= 20; i++) { db.prepare('INSERT INTO versions VALUES(?)').run(i); setVersionAssets(db, 'p', i, [a.hash]) }
  assert.equal(db.prepare('SELECT count(*) n FROM assets').get().n, 1)
  assert.equal(versionAssets(db, 1)[0].hash, a.hash)
  assert.throws(() => setVersionAssets(db, 'p', 1, []), /변경/)
  assert.deepEqual([...getAsset(db, 'p', a.hash).bytes], [...png])
  db.close()
})
test('rejects invalid, oversized, foreign and traversal references', () => {
  const db = setup(), a = putAsset(db, 'p', 'image', png)
  db.prepare('INSERT INTO versions VALUES(1)').run()
  assert.throws(() => putAsset(db, 'p', 'bad', new Uint8Array([1,2,3])), /형식/)
  const ordinaryAssetTooLarge = new Uint8Array(8_000_001)
  ordinaryAssetTooLarge.set(png)
  assert.throws(() => putAsset(db, 'p', 'large.mp4', ordinaryAssetTooLarge), /8MB/)
  assert.throws(() => getAsset(db, 'p', '../secret'), /식별자/)
  assert.throws(() => getAsset(db, 'q', a.hash), /찾지/)
  assert.throws(() => setVersionAssets(db, 'q', 1, [a.hash]), /없는 자산/)
  assert.equal(db.prepare('SELECT count(*) n FROM version_assets').get().n, 0)
  db.close()
})

test('hydrates only approved image and CSS references, never script text', async () => {
  const { referencedAssetHashes } = await import('../src/lib/domains/library/asset-references.ts')
  const { hydrateVersionAssets } = await import('../src/lib/server/domains/library/hydrate-assets.ts')
  const db = setup(), asset = putAsset(db, 'p', 'a.png', png)
  db.prepare('INSERT INTO versions VALUES(1),(2)').run()
  setVersionAssets(db, 'p', 1, [asset.hash]); setVersionAssets(db, 'p', 2, [])
  const ref = `asset://${asset.hash}`
  const source = {html:`<img src="${ref}"><div style="background:url('${ref}')"></div><script>const image = '${ref}'</script>`,css:`.x { background-image: url(${ref}); }`,js:`const x = '${ref}'`}
  assert.deepEqual(referencedAssetHashes(source), [asset.hash])
  const resolved = hydrateVersionAssets(db, 1, source)
  assert.match(resolved.html, /<img src="data:image\/png;base64,/)
  assert.match(resolved.html, /background:url\('data:image\/png;base64,/)
  assert.ok(resolved.html.includes(`<script>const image = '${ref}'</script>`))
  assert.match(resolved.css, /data:image\/png;base64,/)
  assert.equal(resolved.js, source.js)
  assert.throws(() => hydrateVersionAssets(db, 2, source), /연결되지 않은/)
  assert.throws(() => referencedAssetHashes({...source,html:'<img src="asset://../../etc/passwd">'}), /올바르지/)
  db.close()
})
