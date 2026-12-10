import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { command } from './commands.mjs'

test('chunked uploads validate offsets and hashes and downloads resume at any offset', async (t) => {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  listener.close()
  const root = `http://127.0.0.1:${port}`,
    dir = await mkdtemp(join(tmpdir(), 'chunked-transfer-'))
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
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WQAAAABJRU5ErkJggg==',
    'base64'
  )
  const hash = (buffer) => createHash('sha256').update(buffer).digest('hex')
  const { fileId } = await call('begin_file_upload', { size: bytes.length, sha256: hash(bytes) })
  await call('append_file_chunk', { fileId, offset: 4, base64: bytes.subarray(4).toString('base64') }, 400)
  const first = bytes.subarray(0, 4).toString('base64')
  assert.equal((await call('append_file_chunk', { fileId, offset: 0, base64: first })).offset, 4)
  assert.equal((await call('get_file_upload', { fileId })).offset, 4)
  assert.equal((await call('append_file_chunk', { fileId, offset: 0, base64: first })).offset, 4)
  await call('append_file_chunk', { fileId, offset: 0, base64: Buffer.from('xxxx').toString('base64') }, 400)
  await call('append_file_chunk', { fileId, offset: 4, base64: bytes.subarray(4).toString('base64') })
  assert.equal((await call('finish_file_upload', { fileId })).sha256, hash(bytes))
  assert.equal((await call('finish_file_upload', { fileId })).sha256, hash(bytes))
  const project = await call('create_project', { title: 'chunk asset' })
  const asset = await call('upload_asset', { projectId: project.id, name: 'one.png', fileId })
  const staged = await call('get_asset', { projectId: project.id, hash: asset.hash })
  const a = await call('read_file_chunk', { fileId: staged.fileId, offset: 0, length: 7 }),
    b = await call('read_file_chunk', { fileId: staged.fileId, offset: 7 })
  assert.equal(a.eof, false)
  assert.equal(b.eof, true)
  assert.equal(a.chunkSha256, hash(Buffer.from(a.base64, 'base64')))
  assert.deepEqual(Buffer.concat([Buffer.from(a.base64, 'base64'), Buffer.from(b.base64, 'base64')]), bytes)
  assert.equal(b.sha256, hash(bytes))
  const pending = await call('begin_file_upload', { size: 4, sha256: hash(Buffer.from('abcd')) })
  assert.deepEqual(await call('release_file', { fileId: pending.fileId }), { released: true })
  await call('append_file_chunk', { fileId: pending.fileId, offset: 0, base64: first }, 400)
  const bad = await call('begin_file_upload', { size: 4, sha256: hash(Buffer.from('abcd')) })
  await call('append_file_chunk', { fileId: bad.fileId, offset: 0, base64: first })
  await call('finish_file_upload', { fileId: bad.fileId }, 400)
})
