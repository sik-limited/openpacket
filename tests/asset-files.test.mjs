import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { transaction } from '../src/lib/server/transaction.ts'
import { saveAssetFile, readAssetFile } from '../src/lib/server/domains/library/asset-files.ts'
import { referencedAssetHashes, resolveAssetUrls } from '../src/lib/domains/library/asset-references.ts'

const digest = (data) => createHash('sha256').update(data).digest('hex')
function store(t) {
  const dir = mkdtempSync(join(tmpdir(), 'asset-files-'))
  const db = new DatabaseSync(join(dir, 'portfolio.sqlite'))
  db.exec('CREATE TABLE assets(hash TEXT PRIMARY KEY, size INTEGER NOT NULL)')
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const path = (hash) => join(dir, 'assets', hash.slice(0, 2), hash)
  function save(data, hash = digest(data)) {
    saveAssetFile(db, hash, data)
    db.prepare('INSERT OR IGNORE INTO assets VALUES(?,?)').run(hash, data.length)
  }
  return { db, dir, path, save }
}

test('dry runs, failed writes and aborted transactions leave no published assets', (t) => {
  const { db, dir, path, save } = store(t)
  const data = Buffer.from('A')
  const hash = digest(data)
  transaction(db, () => save(data), 'preview')
  assert.equal(existsSync(join(dir, 'assets')), false)
  assert.throws(() =>
    transaction(db, () => {
      save(data)
      save(Buffer.from('B'), digest(Buffer.from('C')))
    })
  )
  assert.equal(existsSync(path(hash)), false)
  assert.equal(db.prepare('SELECT count(*) n FROM assets').get().n, 0)
  transaction(db, () => save(data))
  assert.deepEqual(readAssetFile(db, hash, 1), data)
  assert.throws(() =>
    transaction(db, () => {
      save(data)
      throw Error('abort')
    })
  )
  assert.deepEqual(readFileSync(path(hash)), data)
  writeFileSync(path(hash), Buffer.from('Z'))
  assert.throws(() => readAssetFile(db, hash, 1), /무결성/)
  assert.throws(() => transaction(db, () => save(data)), /무결성/)
})

test('storage refuses symlinked directories and files, even if the target bytes match', (t) => {
  const { db, dir, path, save } = store(t)
  const data = Buffer.from('A')
  const hash = digest(data)
  const target = join(dir, 'outside')
  writeFileSync(target, data)
  symlinkSync(dir, join(dir, 'assets'))
  assert.throws(() => transaction(db, () => save(data)), /무결성/)
  rmSync(join(dir, 'assets'))
  transaction(db, () => save(data))
  rmSync(path(hash))
  symlinkSync(target, path(hash))
  assert.throws(() => readAssetFile(db, hash, data.length), /무결성/)
  assert.throws(() => transaction(db, () => save(data)), /무결성/)
  assert.deepEqual(readFileSync(target), data)
})

test('responsive image variants, video posters, sources and CSS share references without rewriting script text', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((s) => 'asset://' + s.repeat(64))
  const source = {
    html: `<picture><source srcset="${a} 1x, ${b} 2x"><img src="${b}"></picture><video poster="${a}"><source src="${c}"></video><script type="x-shader/x-fragment">${c}</script>`,
    css: `body { background: url("${b}") }`,
    js: `const keep = '${a}'`
  }
  assert.deepEqual(
    referencedAssetHashes(source),
    [a, b, c].map((ref) => ref.slice(8))
  )
  const view = resolveAssetUrls(source, (hash) => 'data:mock,' + hash[0])
  assert.match(view.html, /srcset="data:mock,a 1x, data:mock,b 2x"/)
  assert.match(view.html, /poster="data:mock,a"><source src="data:mock,c"/)
  assert.ok(view.html.includes(c))
  assert.equal(view.js, source.js)
  assert.match(view.css, /data:mock,b/)
})
