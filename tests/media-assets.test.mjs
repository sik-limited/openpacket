import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assetMime,
  getAsset,
  initializeAssets,
  inspectAssetBytes,
  putAsset
} from '../src/lib/server/domains/library/assets.ts'
import {
  assetAccept,
  assetLimit,
  MAX_ASSET_BYTES,
  ORDINARY_ASSET_BYTES
} from '../src/lib/domains/library/asset-formats.ts'
import { prepareImport } from '../src/lib/server/domains/library/import-pages.ts'
import { createBackup, checksum, readArchive, writeArchive } from '../src/lib/server/domains/history/backup.ts'
import { restoreBackup } from '../src/lib/server/domains/history/restore-copy.ts'

function box(type, ...parts) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(8 + parts.reduce((total, part) => total + part.length, 0))
  header.write(type, 4, 'latin1')
  return Buffer.concat([header, ...parts])
}

function mp4(size = 1, track = 'vide') {
  const handler = Buffer.alloc(12)
  handler.write(track, 8)
  return Buffer.concat([
    box('ftyp', Buffer.from('isom\0\0\0\0mp42')),
    box('moov', box('trak', box('mdia', box('hdlr', handler)))),
    box('mdat', Buffer.alloc(size))
  ])
}

function element(id, ...parts) {
  const size = parts.reduce((total, part) => total + part.length, 0)
  assert.ok(size < 127)
  return Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([128 | size]), ...parts])
}

function webm(type = 'webm', track = 1) {
  return Buffer.concat([
    element('1a45dfa3', element('4282', Buffer.from(type))),
    element(
      '18538067',
      element('1654ae6b', element('ae', element('83', Buffer.of(track)))),
      element('1f43b675', Buffer.of(0))
    )
  ])
}

const avif = Buffer.concat([
  box('ftyp', Buffer.from('avif\0\0\0\0mif1')),
  box('meta', Buffer.alloc(4), box('idat', Buffer.of(0)))
])
const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"><stop offset="0" stop-color="blue"/></linearGradient></defs><rect width="20" height="20" fill="url(#g)"/></svg>'
)

function database(path = ':memory:') {
  const db = new DatabaseSync(path)
  db.exec(
    'CREATE TABLE projects(id TEXT PRIMARY KEY,revision INTEGER,updated INTEGER,data TEXT); CREATE TABLE versions(version INTEGER PRIMARY KEY,source TEXT,wiki TEXT); CREATE TABLE history(project TEXT,revision INTEGER,at INTEGER,kind TEXT,label TEXT,data TEXT,PRIMARY KEY(project,revision))'
  )
  initializeAssets(db)
  const project = {
    id: 'p',
    title: 'Media',
    type: 'portfolio',
    pageSize: { unit: 'px', width: 1280, height: 720 },
    pages: [],
    order: [],
    slideGroups: [],
    revision: 1
  }
  db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(project.id, 1, 1, JSON.stringify(project))
  db.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run(
    project.id,
    1,
    1,
    'draft',
    '',
    JSON.stringify(project)
  )
  return db
}

test('recognizes video tracks, AVIF image containers and a restricted static SVG subset by bytes', () => {
  assert.equal(assetMime(mp4()), 'video/mp4')
  assert.equal(assetMime(webm()), 'video/webm')
  assert.equal(assetMime(avif), 'image/avif')
  assert.equal(assetMime(svg), 'image/svg+xml')
  assert.throws(() => assetMime(mp4(1, 'soun')))
  assert.throws(() => assetMime(mp4().subarray(0, -1)))
  assert.throws(() => assetMime(webm('matroska')))
  assert.throws(() => assetMime(webm('webm', 2)))
  assert.throws(() => assetMime(box('ftyp', Buffer.from('heic\0\0\0\0mif1'))))
  assert.throws(() =>
    assetMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>'))
  )
  assert.throws(() =>
    assetMime(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://example.test/image.svg#x"/></svg>'
      )
    )
  )
  assert.throws(() => assetMime(Buffer.from('void main() { gl_Position = vec4(1.0); }')))
})

test('chooses byte limits from video MIME while filename limits are only client hints', (t) => {
  const db = database()
  t.after(() => db.close())
  const video = mp4(ORDINARY_ASSET_BYTES + 1)
  assert.equal(putAsset(db, 'p', 'clip.bin', video).mime, 'video/mp4')
  assert.equal(assetLimit('clip.MP4'), MAX_ASSET_BYTES)
  assert.equal(assetLimit('image.avif'), ORDINARY_ASSET_BYTES)
  assert.match(assetAccept, /video\/webm/)
  assert.throws(() => inspectAssetBytes(mp4(MAX_ASSET_BYTES + 1)), /32MB/)
})

test('HTML bundles resolve local video and poster references to hashes and reject a mislabeled file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openpacket-import-media-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [name, content] of [
    ['clip.mp4', mp4()],
    ['clip.webm', webm()],
    ['poster.avif', avif],
    ['image.svg', svg]
  ])
    writeFileSync(join(dir, name), content)
  writeFileSync(
    join(dir, 'slide.html'),
    '<video poster="poster.avif"><source src="clip.mp4" type="video/mp4"><source src="clip.webm" type="video/webm"></video><img src="image.svg">'
  )
  writeFileSync(join(dir, 'bad.mp4'), 'Plain text')
  writeFileSync(join(dir, 'bad.html'), '<video src="bad.mp4">Fallback</video>')
  const result = prepareImport({ root: dir, files: [{ path: 'slide.html' }, { path: 'bad.html' }] })
  assert.equal(result.valid, false)
  assert.deepEqual(
    result.failures.map(({ path }) => path),
    ['bad.html']
  )
  assert.equal(result.assets.length, 4)
  assert.equal(result.pages.length, 1)
  const page = result.pages[0]
  assert.match(page.html, /poster="asset:\/\/[a-f0-9]{64}"/u)
  assert.equal([...page.html.matchAll(/src="asset:\/\//gu)].length, 3)
})

test('disk stores exact bytes, while backups validate the restored bytes and MIME', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openpacket-disk-media-'))
  const source = database(join(dir, 'portfolio.sqlite'))
  const target = database()
  t.after(() => {
    source.close()
    target.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const video = mp4()
  const saved = putAsset(source, 'p', 'clip.mp4', video)
  const row = source.prepare('SELECT hash,mime,size FROM assets').get()
  assert.equal(row.size, video.length)
  const filePath = join(dir, 'assets', saved.hash.slice(0, 2), saved.hash)
  assert.deepEqual(readFileSync(filePath), video)
  const archive = createBackup(source, 'p')
  const restored = restoreBackup(target, archive)
  assert.deepEqual(getAsset(target, restored.projectId, saved.hash), { bytes: video, mime: 'video/mp4' })
  const contents = readArchive(archive)
  // Version 1 archives (one JSON envelope, base64 media) still restore.
  const legacy = JSON.stringify({
    ...contents,
    assets: contents.assets.map((row) => ({ ...row, bytes: row.bytes.load().toString('base64') })),
    submissions: contents.submissions.map((row) => ({ ...row, bytes: row.bytes.load().toString('base64') })),
    history: contents.history.map((row) => ({ ...row, data: row.data.load().toString() })),
    versions: contents.versions.map((row) => ({ ...row, source: row.source.load().toString(), wiki: row.wiki.load().toString() }))
  })
  const old = restoreBackup(target, Buffer.from(JSON.stringify({ format: 'openpacket-backup', sha256: checksum(legacy), payload: legacy })))
  assert.deepEqual(getAsset(target, old.projectId, saved.hash), { bytes: video, mime: 'video/mp4' })
  contents.assets[0].mime = 'image/svg+xml'
  assert.throws(() => restoreBackup(target, writeArchive(contents)))
  assert.equal(target.prepare('SELECT count(*) AS n FROM projects').get().n, 3)
  writeFileSync(filePath, Buffer.alloc(video.length))
  assert.throws(() => getAsset(source, 'p', saved.hash), /무결성/u)
})

test('HTML import preserves inline GLSL data blocks and rejects external or executable scripts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openpacket-import-shaders-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const vertex = '<script type="x-shader/x-vertex" id="vert">void main(){gl_Position=vec4(1.);}</script>'
  const fragment = '<script type="x-shader/x-fragment" id="frag">void main(){gl_FragColor=vec4(1.);}</script>'
  writeFileSync(
    join(dir, 'slide.html'),
    '<head>' + vertex + '</head><body>' + fragment + '<canvas></canvas></body>'
  )
  writeFileSync(join(dir, 'remote.html'), '<script type="x-shader/x-vertex" src="local.glsl"></script>')
  writeFileSync(join(dir, 'unsafe.html'), '<script type="module">alert(1)</script>')
  const result = prepareImport({
    root: dir,
    files: ['slide.html', 'remote.html', 'unsafe.html'].map((path) => ({ path }))
  })
  assert.equal(result.pages.length, 1)
  assert.equal(result.pages[0].html, vertex + fragment + '<canvas></canvas>')
  assert.deepEqual(result.assets, [])
  assert.equal(result.failures.length, 2)
})

