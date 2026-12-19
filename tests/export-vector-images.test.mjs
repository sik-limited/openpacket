import { command, upload, download } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { zlibSync } from 'fflate'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'

// An opaque, photo-like RGB PNG: smooth gradients with grain, which PNG compresses poorly.
function photoPng(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (bytes) => {
    let c = 0xffffffff
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 'ascii')
    Buffer.from(data).copy(out, 8)
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length)
    return out
  }
  const raw = Buffer.alloc((width * 3 + 1) * height)
  let seed = 1
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const grain = (seed >> 16) % 24
      const i = y * (width * 3 + 1) + 1 + x * 3
      raw[i] = (x * 255) / width + grain
      raw[i + 1] = (y * 255) / height + grain
      raw[i + 2] = 128 + grain
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array())
  ])
}
function images(pdf) {
  return pdf.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter((object) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image')
    .map((object) => ({
      filter: object.dict.get(PDFName.of('Filter'))?.toString(),
      width: Number(object.dict.get(PDFName.of('Width'))?.toString())
    }))
}

test('vector PDF stores opaque photos as JPEG at the print resolution and leaves pixel art alone', async (t) => {
  const finder = createServer().listen(0, '127.0.0.1')
  await once(finder, 'listening')
  const { port } = finder.address()
  finder.close()
  const root = `http://127.0.0.1:${port}`,
    dir = await mkdtemp(join(tmpdir(), 'export-images-'))
  const server = spawn(process.execPath, ['build'], {
    env: { ...process.env, OPENPACKET_SAMPLES: 'off', OPENPACKET_DATA: dir, ORIGIN: root, HOST: '127.0.0.1', PORT: String(port), BODY_SIZE_LIMIT: 'Infinity' },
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
  let p = await command(root, 'create_project', { title: 'Images' })
  const asset = await command(root, 'upload_asset', {
    projectId: p.id,
    name: 'photo.png',
    fileId: await upload(root, photoPng(1800, 1200))
  })
  const exportWith = async (style, more) => {
    p = await command(root, 'patch_page', {
      projectId: p.id,
      expectedRevision: p.revision,
      pageId: p.order[0],
      operations: [{ op: 'set', part: 'html', text: `<img src="asset://${asset.hash}" style="width:300px;height:200px;${style}">` }]
    })
    const file = await command(root, 'export_portfolio', { projectId: p.id, revision: p.revision, format: 'pdf', vector: true, ...more })
    const bytes = await download(root, file.fileId)
    return { bytes, images: images(await PDFDocument.load(bytes)) }
  }

  const original = await exportWith('', {})
  assert.deepEqual(original.images, [{ filter: '/FlateDecode', width: 1800 }])
  // 300 px on a 1280 px slide printed across A4 needs about 820 px at 300 ppi.
  const print = await exportWith('', { imageQuality: 'print' })
  assert.equal(print.images.length, 1)
  assert.equal(print.images[0].filter, '/DCTDecode')
  assert.ok(print.images[0].width >= 800 && print.images[0].width <= 840, String(print.images[0].width))
  assert.ok(print.bytes.length < original.bytes.length / 4)
  const web = await exportWith('', { imageQuality: 'web' })
  assert.ok(web.images[0].width < print.images[0].width)
  assert.ok(web.bytes.length < print.bytes.length)
  // Hard-edged pixel art keeps every pixel: it may become JPEG but is never resized.
  const crisp = await exportWith('image-rendering:pixelated', { imageQuality: 'print' })
  assert.deepEqual(crisp.images, [{ filter: '/DCTDecode', width: 1800 }])
})
