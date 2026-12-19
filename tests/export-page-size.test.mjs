import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { PDFDocument } from 'pdf-lib'
import { DatabaseSync } from 'node:sqlite'
import { unzipSync } from 'fflate'
import { command, download } from './commands.mjs'
import { jpegDimensions } from '../src/lib/domains/board/thumbnail-cache.ts'

function pngSize(bytes) {
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}
test(
  'mixed page formats preserve PDF size and control image and historical thumbnail dimensions',
  { timeout: 120000 },
  async (t) => {
    const listener = createServer().listen(0, '127.0.0.1')
    await once(listener, 'listening')
    const { port } = listener.address()
    listener.close()
    const root = `http://127.0.0.1:${port}`,
      dir = await mkdtemp(join(tmpdir(), 'export-page-size-'))
    const server = spawn(process.execPath, ['build'], {
      env: {
        ...process.env,
        OPENPACKET_DATA: dir,
        OPENPACKET_SAMPLES: 'off',
        HOST: '127.0.0.1',
        PORT: String(port),
        ORIGIN: root
      },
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
    const call = (name, args, status = 200) => command(root, name, args, status)
    let p = await call('create_project', { title: 'mixed' })
    p = await call('set_page_size', {
      projectId: p.id,
      expectedRevision: p.revision,
      pageSize: { width: 640, height: 480, unit: 'px' }
    })
    p = await call('add_page', {
      projectId: p.id,
      expectedRevision: p.revision,
      title: 'portrait',
      pageSize: { width: 210, height: 297, unit: 'mm' }
    })
    const [first, second] = p.order
    for (const pageId of p.order)
      p = await call('set_page_visibility', {
        projectId: p.id,
        expectedRevision: p.revision,
        pageId,
        visibility: 'public'
      })
    const version = p.pages.find((page) => page.id === first).version,
      originalRevision = p.revision
    const thumb = async (revision) => {
      const item = await call('get_thumbnail', { projectId: p.id, revision, version })
      const { width, height } = jpegDimensions(await download(root, item.fileId))
      return [width, height]
    }
    assert.deepEqual(await thumb(originalRevision), [240, 180])
    const image = await call('export_portfolio', {
      projectId: p.id,
      revision: p.revision,
      format: 'png',
      scale: 2
    })
    const images = unzipSync(await download(root, image.fileId))
    assert.deepEqual(pngSize(Buffer.from(images['001.png'])), [1280, 960])
    assert.deepEqual(pngSize(Buffer.from(images['002.png'])), [1588, 2246])
    const result = await call('export_portfolio', {
      projectId: p.id,
      revision: p.revision,
      format: 'pdf',
      scale: 2
    })
    const pdf = await PDFDocument.load(await download(root, result.fileId))
    assert.deepEqual([pdf.getPages()[0].getWidth(), pdf.getPages()[0].getHeight()], [480, 360])
    assert.ok(Math.abs(pdf.getPages()[1].getWidth() - (210 * 72) / 25.4) < 0.001)
    assert.ok(Math.abs(pdf.getPages()[1].getHeight() - (297 * 72) / 25.4) < 0.001)
    p = await call('set_page_size', {
      projectId: p.id,
      expectedRevision: p.revision,
      pageSize: { width: 640, height: 640, unit: 'px' },
      pageIds: [first]
    })
    assert.deepEqual(await thumb(p.revision), [240, 240])
    assert.deepEqual(await thumb(originalRevision), [240, 180])
    const sql = new DatabaseSync(join(dir, 'default', 'portfolio.sqlite'), { readOnly: true })
    const cached = sql
      .prepare('SELECT width,height FROM thumbnail_cache WHERE version=? ORDER BY height')
      .all(version)
    assert.deepEqual(
      cached.map(({ width, height }) => [width, height]),
      [
        [640, 480],
        [640, 640]
      ]
    )
    sql.close()
    assert.equal(p.pages.find((page) => page.id === second).pageSize.height, 297)
    const resume = await call('create_project', { title: 'resume', type: 'resume', pageSize: 'a5' })
    const published = await call('set_page_visibility', {
      projectId: resume.id,
      expectedRevision: resume.revision,
      pageId: resume.order[0],
      visibility: 'public'
    })
    const small = await call('export_portfolio', {
      projectId: published.id,
      revision: published.revision,
      format: 'pdf'
    })
    const smallPdf = await PDFDocument.load(await download(root, small.fileId))
    assert.ok(Math.abs(smallPdf.getPages()[0].getWidth() - (148 * 72) / 25.4) < 0.001)
    assert.ok(!small.report.issues.some((issue) => issue.code === 'body-clipped'))
    await call(
      'export_portfolio',
      { projectId: published.id, revision: published.revision, format: 'pdf', scale: 2 },
      400
    )
  }
)
