import { failure, OperationError } from '#lib/server/commands/errors.ts'
import { json, type RequestHandler } from '@sveltejs/kit'
import { profileFor } from '#lib/server/commands/access.ts'
import { stage, uploadLimit } from '#lib/server/commands/files.ts'
export const POST: RequestHandler = async ({ request }) => {
  try {
    const profile = profileFor(request)
    if (profile === 'public') throw new OperationError(403, 'Editor access required')
    if (request.headers.get('content-type') !== 'application/octet-stream')
      return new Response(null, { status: 415 })
    const limit = uploadLimit(profile)
    const length = Number(request.headers.get('content-length'))
    if (!Number.isSafeInteger(length) || length < 1 || length > limit)
      return new Response(null, { status: 413 })
    const bytes = new Uint8Array(await request.arrayBuffer())
    if (bytes.length !== length) return new Response(null, { status: 400 })
    return json(stage(bytes, 'application/octet-stream', profile, 'upload'), {
      headers: { 'Cache-Control': 'no-store' }
    })
  } catch (e) {
    return failure(e)
  }
}
