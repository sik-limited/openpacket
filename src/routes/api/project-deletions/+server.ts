import { json, type RequestHandler } from '@sveltejs/kit'
import { z } from 'zod'
import { profileFor } from '#lib/server/commands/access.ts'
import { failure, OperationError } from '#lib/server/commands/errors.ts'
import { ensureSaved } from '#lib/server/commands/live.ts'
import { listProjectDeletions, restoreProjectDeletion, scheduleProjectDeletion } from '#lib/server/project-deletions.ts'

const headers = { 'Cache-Control': 'no-store' }
const change = z.strictObject({ id: z.uuid(), revision: z.int().positive() })

function requireManagement(request: Request) {
  if (profileFor(request) !== 'management') throw new OperationError(403, 'Management access required')
}

export const GET: RequestHandler = ({ request }) => {
  try {
    requireManagement(request)
    return json(listProjectDeletions(), { headers })
  } catch (error) {
    return failure(error)
  }
}

export const POST: RequestHandler = async ({ request }) => {
  try {
    requireManagement(request)
    const { id, revision } = change.parse(await request.json())
    ensureSaved(id)
    return json(scheduleProjectDeletion(id, revision), { headers })
  } catch (error) {
    return failure(error)
  }
}

export const DELETE: RequestHandler = ({ request, url }) => {
  try {
    requireManagement(request)
    const { id, revision } = change.parse({
      id: url.searchParams.get('id'),
      revision: Number(url.searchParams.get('revision'))
    })
    return json(restoreProjectDeletion(id, revision), { headers })
  } catch (error) {
    return failure(error)
  }
}
