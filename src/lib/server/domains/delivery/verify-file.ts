import { crc32 } from 'node:zlib'
import { m } from '#lib/paraglide/messages.js'
import { PDFDocument } from 'pdf-lib'
import { unzipSync } from 'fflate'

// Exported images must have a complete container, nonempty pixel data and
// dimensions. The renderer also decodes the actual captures in Chromium.
export function validImage(data: Uint8Array, format: 'png' | 'jpg') {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (format === 'png') {
    if (bytes.length < 57 || bytes.readBigUInt64BE(0) !== 0x89504e470d0a1a0an) return false
    let pixels = 0
    for (let pos = 8; pos + 12 <= bytes.length;) {
      const size = bytes.readUInt32BE(pos)
      const tag = bytes.toString('ascii', pos + 4, pos + 8)
      const end = pos + 8 + size
      if (end + 4 > bytes.length || crc32(bytes.subarray(pos + 4, end)) !== bytes.readUInt32BE(end))
        return false
      if (pos === 8 && (tag !== 'IHDR' || size !== 13 || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)))
        return false
      if (tag === 'IDAT') pixels += size
      if (tag === 'IEND') return pixels > 0 && size === 0 && end + 4 === bytes.length
      pos = end + 4
    }
    return false
  }
  if (
    bytes.length < 24 ||
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    return false
  let frame = false
  for (let i = 2; i + 4 < bytes.length;) {
    if (bytes[i++] !== 0xff) return false
    const marker = bytes[i++]
    const size = bytes.readUInt16BE(i)
    if (size < 2 || i + size >= bytes.length - 2) return false
    if (marker >= 0xc0 && marker <= 0xc2)
      frame = size >= 11 && !!bytes.readUInt16BE(i + 3) && !!bytes.readUInt16BE(i + 5)
    if (marker === 0xda) return frame && size >= 8
    i += size
  }
  return false
}

/** Compare actual file structure to the ordered pages used for rendering. */
export async function verifyFile(bytes: Uint8Array, format: 'pdf' | 'png' | 'jpg', pageIds: string[]) {
  const issues: { pageId?: string; code: string; message: string }[] = []
  const add = (code: string, message: string, pageId?: string) => issues.push({ code, message, pageId })
  if (!bytes.byteLength) add('empty-file', m.app_export_empty_file())
  try {
    if (format === 'pdf') {
      // Yield periodically so a large PDF does not monopolize the editor server.
      const pdf = await PDFDocument.load(bytes, { parseSpeed: 250 })
      if (pdf.getPageCount() !== pageIds.length)
        add('page-count', m.app_export_page_count({ expected: pageIds.length, actual: pdf.getPageCount() }))
      // A PDF does not carry application page IDs; count alone cannot establish content order.
    } else if (pageIds.length > 1) {
      const files = unzipSync(bytes)
      const expected = pageIds.map((_, i) => `${String(i + 1).padStart(3, '0')}.${format}`)
      if (Object.keys(files).length !== expected.length) add('page-count', m.app_export_image_count())
      for (const [i, name] of expected.entries())
        if (!files[name]?.byteLength || !validImage(files[name], format))
          add('missing-image', m.app_export_file_missing({ name }), pageIds[i])
    } else if (!validImage(bytes, format)) add('invalid-file', m.app_export_image_format(), pageIds[0])
  } catch {
    add('invalid-file', m.app_export_file_unreadable())
  }
  return { bytes: bytes.byteLength, pageCount: pageIds.length, issues, valid: issues.length === 0 }
}
