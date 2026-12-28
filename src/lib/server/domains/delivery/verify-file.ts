import { m } from '#lib/paraglide/messages.js'
import { PDFDocument } from 'pdf-lib'
import { unzipSync } from 'fflate'

/** Compare actual file structure to the ordered pages used for rendering. */
export async function verifyFile(bytes: Uint8Array, format: 'pdf' | 'png' | 'jpg', pageIds: string[]) {
  const issues: { pageId?: string; code: string; message: string }[] = []
  const add = (code: string, message: string, pageId?: string) => issues.push({ code, message, pageId })
  if (!bytes.byteLength) add('empty-file', m.app_export_empty_file())
  const validImage = (data: Uint8Array) =>
    format === 'png'
      ? data.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => data[i] === v)
      : data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255
  try {
    if (format === 'pdf') {
      // Parse without yielding to the event loop every 100 objects: the same check, about 1.4× faster.
      const pdf = await PDFDocument.load(bytes, { parseSpeed: Infinity })
      if (pdf.getPageCount() !== pageIds.length)
        add('page-count', m.app_export_page_count({ expected: pageIds.length, actual: pdf.getPageCount() }))
      // A PDF does not carry application page IDs; count alone cannot establish content order.
    } else if (pageIds.length > 1) {
      const files = unzipSync(bytes)
      const expected = pageIds.map((_, i) => `${String(i + 1).padStart(3, '0')}.${format}`)
      if (Object.keys(files).length !== expected.length) add('page-count', m.app_export_image_count())
      for (const [i, name] of expected.entries())
        if (!files[name]?.byteLength || !validImage(files[name]))
          add('missing-image', m.app_export_file_missing({ name }), pageIds[i])
    } else if (!validImage(bytes)) add('invalid-file', m.app_export_image_format(), pageIds[0])
  } catch {
    add('invalid-file', m.app_export_file_unreadable())
  }
  return { bytes: bytes.byteLength, pageCount: pageIds.length, issues, valid: issues.length === 0 }
}
