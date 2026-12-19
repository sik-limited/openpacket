import { command, download } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { inflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'

test('vector PDF keeps text, and cancelled export jobs free the renderer', async (t) => {
  const portFinder = createServer().listen(0, '127.0.0.1')
  await once(portFinder, 'listening')
  const { port } = portFinder.address()
  portFinder.close()
  const root = `http://127.0.0.1:${port}`,
    dir = await mkdtemp(join(tmpdir(), 'export-vector-'))
  const server = spawn(process.execPath, ['build'], {
    env: { ...process.env, OPENPACKET_SAMPLES: 'off', OPENPACKET_DATA: dir, ORIGIN: root, HOST: '127.0.0.1', PORT: String(port) },
    stdio: 'ignore'
  })
  t.after(async () => {
    server.kill('SIGKILL')
    await rm(dir, { recursive: true, force: true })
  })
  for (let i = 0; i < 100; i++) {
    if ((await fetch(root).catch(() => null))?.ok) break
    await delay(80)
  }
  let p = await command(root, 'create_project', { title: 'Vector' })
  p = await command(root, 'patch_page', {
    projectId: p.id,
    expectedRevision: p.revision,
    pageId: p.order[0],
    operations: [{ op: 'set', part: 'html', text: '<h1 style="font-size:90px">VECTORWORD</h1>' }]
  })
  const at = { projectId: p.id, revision: p.revision, format: 'pdf' }

  const vector = await command(root, 'export_portfolio', { ...at, vector: true })
  const bytes = await download(root, vector.fileId)
  const pdf = await PDFDocument.load(bytes)
  assert.equal(pdf.getPageCount(), 1)
  // A vector page draws text with a font; an image PDF only places one picture.
  const resources = pdf.getPage(0).node.Resources()
  assert.ok(resources?.lookup(PDFName.of('Font')), 'vector page embeds a font')
  const content = pdf
    .getPage(0)
    .node.normalizedEntries()
    .Contents.asArray()
    .map((ref) => pdf.context.lookup(ref))
    .filter((stream) => stream instanceof PDFRawStream)
    .map((stream) => inflateSync(stream.contents).toString('latin1'))
    .join('')
  assert.match(content, /\bTj\b|\bTJ\b/, 'vector page has text-showing operators')

  // Two slides with the same text share their glyph outlines instead of each keeping a copy.
  let twin = await command(root, 'add_page', { projectId: p.id, expectedRevision: p.revision, title: 'Twin' })
  twin = await command(root, 'patch_page', {
    projectId: p.id,
    expectedRevision: twin.revision,
    pageId: twin.order[1],
    operations: [{ op: 'set', part: 'html', text: '<h1 style="font-size:90px">VECTORWORD</h1>' }]
  })
  const pair = await command(root, 'export_portfolio', { projectId: p.id, revision: twin.revision, format: 'pdf', vector: true })
  const shared = await PDFDocument.load(await download(root, pair.fileId))
  assert.equal(shared.getPageCount(), 2)
  const streams = shared.context
    .enumerateIndirectObjects()
    .filter(([, object]) => object instanceof PDFRawStream)
    .map(([, object]) => createHash('sha256').update(object.contents).digest('hex'))
  assert.equal(new Set(streams).size, streams.length, 'no stream is stored twice')

  // Image quality on the default 1280 × 720 page: web keeps 1.5×, print reaches 300 dpi
  // across a full A4 page (3508 px), which takes 3×.
  const pngWidth = async (file) => (await download(root, file.fileId)).readUInt32BE(16)
  const web = await command(root, 'export_portfolio', { ...at, format: 'png', imageQuality: 'web' })
  const print = await command(root, 'export_portfolio', { ...at, format: 'png', imageQuality: 'print' })
  assert.equal(await pngWidth(web), 1920)
  assert.equal(await pngWidth(print), 3840)
  // An explicit scale still wins over the quality's scale.
  assert.equal(await pngWidth(await command(root, 'export_portfolio', { ...at, format: 'png', imageQuality: 'print', scale: 1 })), 1280)

  // Picked slides export in the order given; duplicates and mixed pageId/pageIds are refused.
  const ordered = await command(root, 'export_portfolio', { projectId: p.id, revision: twin.revision, format: 'pdf', vector: true, pageIds: [twin.order[1], twin.order[0]] })
  assert.equal((await PDFDocument.load(await download(root, ordered.fileId))).getPageCount(), 2)
  assert.deepEqual(ordered.report.pageIds, [twin.order[1], twin.order[0]])
  await command(root, 'export_portfolio', { projectId: p.id, revision: twin.revision, format: 'pdf', pageIds: [twin.order[0], twin.order[0]] }, 400)
  await command(root, 'export_portfolio', { projectId: p.id, revision: twin.revision, format: 'pdf', pageId: twin.order[0], pageIds: [twin.order[1]] }, 400)

  await command(root, 'export_portfolio', { ...at, vector: true, scale: 2 }, 400)
  await command(root, 'export_portfolio', { ...at, format: 'png', vector: true }, 400)

  // Cancel several jobs mid-render, then check a new export still completes.
  const start = (args) => command(root, 'start_job', { task: { name: 'export_portfolio', args: { ...at, ...args } } })
  for (const args of [{}, { vector: true }, { format: 'png' }, {}, { vector: true }]) {
    const job = await start(args)
    await delay(50 + Math.random() * 400)
    await command(root, 'cancel_job', { projectId: p.id, jobId: job.jobId })
  }
  const job = await start({ vector: true })
  let state
  for (let i = 0; i < 300; i++) {
    state = await command(root, 'get_job', { projectId: p.id, jobId: job.jobId })
    if (state.status !== 'queued' && state.status !== 'running') break
    await delay(100)
  }
  assert.equal(state.status, 'completed', JSON.stringify(state.progress))
  assert.equal(state.result.actualFormat, 'pdf')
})
