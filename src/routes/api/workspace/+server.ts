import { json, type RequestHandler } from '@sveltejs/kit'
import { z } from 'zod'
import { DEFAULT_WORKSPACE } from '#lib/workspace-url.ts'
import { gallerySelection, listWorkspaces, selectWorkspace, watchGallery, workspaceId } from '#lib/server/workspace.ts'
import { profileFor, streamExpiry } from '#lib/server/commands/access.ts'
import { failure, OperationError } from '#lib/server/commands/errors.ts'
import { eventStream } from '#lib/server/event-stream.ts'

const headers = { 'Cache-Control': 'no-store' }

export const GET: RequestHandler = ({ request, url }) => {
  try {
    const profile = profileFor(request)
    if (url.searchParams.get('watch') === '1') {
      if (profile === 'public') throw new OperationError(403, 'Editor access required')
      return eventStream(request.signal, watchGallery, streamExpiry(request))
    }
    if (url.searchParams.get('catalog') === '1') {
      if (profile !== 'management') throw new OperationError(403, 'Management access required')
      return json({ currentId: workspaceId(), selectedId: gallerySelection().id, workspaces: listWorkspaces() }, { headers })
    }
    // Public discovery never exposes the local user's current workspace.
    return json(profile === 'public' ? { id: DEFAULT_WORKSPACE, selection: null } : gallerySelection(), {
      headers
    })
  } catch (error) {
    return failure(error)
  }
}

export const POST: RequestHandler = async ({ request }) => {
  try {
    if (profileFor(request) !== 'management') throw new OperationError(403, 'Management access required')
    const { id } = z.strictObject({ id: z.string().min(1).max(64) }).parse(await request.json())
    const selected = selectWorkspace(id)
    if (!selected) throw new OperationError(404, 'Unknown workspace', undefined, 'unknown_workspace')
    return json(selected, { headers })
  } catch (error) {
    return failure(error)
  }
}
