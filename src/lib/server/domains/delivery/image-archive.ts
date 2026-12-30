import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { Zip, ZipPassThrough } from 'fflate'
import { m } from '#lib/paraglide/messages.js'

// Consume one already decoded and validated screenshot at a time. Never retain
// earlier frames or inflate an entire ZIP to check the final download.
export async function writeImageArchive(
  path: string,
  format: 'png' | 'jpg',
  count: number,
  produce: (append: (index: number, bytes: Uint8Array) => Promise<void>) => Promise<void>,
  signal?: AbortSignal
) {
  const file = await open(path, 'wx', 0o600)
  const hash = createHash('sha256')
  let size = 0,
    next = 0,
    finished = false
  const chunks: Uint8Array[] = []
  const entries: { name: string; size: number; crc: number }[] = []
  const zip = new Zip((error, chunk, final) => {
    if (error) throw error
    if (final) {
      // fflate emits the central directory in the final chunk. Check the
      // ordered names, lengths and checksums without reloading the archive.
      const directory = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
      let offset = 0
      for (const entry of entries) {
        const nameLength = directory.readUInt16LE(offset + 28)
        if (
          directory.readUInt32LE(offset) !== 0x02014b50 ||
          directory.readUInt32LE(offset + 16) !== entry.crc >>> 0 ||
          directory.readUInt32LE(offset + 24) !== entry.size ||
          directory.toString('utf8', offset + 46, offset + 46 + nameLength) !== entry.name
        )
          throw Error(m.app_render_file_check_failed())
        offset += 46 + nameLength + directory.readUInt16LE(offset + 30) + directory.readUInt16LE(offset + 32)
      }
      if (
        directory.readUInt32LE(directory.length - 22) !== 0x06054b50 ||
        directory.readUInt16LE(directory.length - 12) !== count
      )
        throw Error(m.app_export_image_count())
    }
    chunks.push(chunk)
    finished = final
  })
  const flush = async () => {
    for (const chunk of chunks) {
      signal?.throwIfAborted()
      hash.update(chunk)
      await file.writeFile(chunk, { signal })
      size += chunk.length
    }
    chunks.length = 0
  }
  try {
    await produce(async (index, bytes) => {
      if (index !== next++ || !bytes.length) throw Error(m.app_export_image_count())
      const entry = new ZipPassThrough(String(index + 1).padStart(3, '0') + '.' + format)
      zip.add(entry)
      entry.push(bytes, true)
      entries.push({ name: entry.filename, size: bytes.length, crc: entry.crc })
      await flush()
    })
    if (next !== count) throw Error(m.app_export_image_count())
    zip.end()
    await flush()
    if (!finished || !size || (await file.stat()).size !== size) throw Error(m.app_render_file_check_failed())
    // stageDownload independently hashes the bytes read back from disk.
    return { size, hash: hash.digest('hex') }
  } finally {
    zip.terminate()
    await file.close()
  }
}
