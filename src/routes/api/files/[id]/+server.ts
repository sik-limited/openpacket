import type { RequestHandler } from '@sveltejs/kit'
import { profileFor } from '#lib/server/commands/access.ts'
import { resolveFile } from '#lib/server/commands/files.ts'
import { serveDownload } from '#lib/server/commands/disk-transfers.ts'
export const GET: RequestHandler = ({ request, params }) => {
  try {
    const profile = profileFor(request)
    if (profile === 'public') throw Error()
    const streamed = serveDownload(params.id ?? '', profile)
    if (streamed) return streamed
    const file = resolveFile(params.id ?? '', profile)
    if (file.kind === 'upload' || file.kind === 'partial') throw Error()
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        'Content-Type': file.mime,
        'Content-Disposition': 'attachment',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}
