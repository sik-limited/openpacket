import type { RequestHandler } from '@sveltejs/kit'
import { z } from 'zod'
import { profileFor } from '#lib/server/commands/access.ts'
import { failure, OperationError } from '#lib/server/commands/errors.ts'
import { removeSampleProject } from '#lib/server/db.ts'

export const DELETE: RequestHandler = ({ params, request, url }) => {
  try {
    if (profileFor(request) !== 'management') throw new OperationError(403, 'Management access required')
    const id = z.uuid().parse(params.id)
    const revision = z.coerce.number().int().positive().parse(url.searchParams.get('revision'))
    removeSampleProject(id, revision)
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return failure(error)
  }
}
