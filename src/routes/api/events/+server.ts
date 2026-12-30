import { eventStream } from '#lib/server/event-stream.ts'
import { presence } from '#lib/commands/runtime.ts'
import { updatePresence } from '#lib/server/commands/live.ts'
import { failure, OperationError } from '#lib/server/commands/errors.ts'
import { allowedProjects, streamExpiry, streamProfile, profileFor, viewerCookie } from '#lib/server/commands/access.ts'
import { workspaceEvents, readProject } from '#lib/server/db.ts'
import type { RequestHandler } from '@sveltejs/kit'
export const POST: RequestHandler = async ({ request }) => {
  try {
    updatePresence(profileFor(request), presence.parse(await request.json()))
    return new Response(null, { status: 204 })
  } catch (error) {
    return failure(error)
  }
}

export const GET: RequestHandler = ({ request, url, cookies }) => {
  const events = workspaceEvents()
  const viewer = cookies.get(viewerCookie())
  const permitted = allowedProjects(streamProfile(request, viewer))
  const project = url.searchParams.get('id')
  let revision = 0
  if (project) {
    try {
      revision = readProject(project).revision
    } catch {
      return failure(new OperationError(404, 'Unknown project'))
    }
  }
  const includeEditors = url.searchParams.get('editors') === '1'
  return eventStream(request.signal, (send) => {
    const visible = (id: string) => (!project || project === id) && (!id || !permitted || permitted.has(id))
    const changed = (id: string, revision: number, change?: { source: string; command: string }) => {
      if (visible(id)) send({ id, revision, ...change })
    }
    const presenceChanged = (id: string) => {
      if (visible(id)) send({ id, event: 'editor' })
    }
    events.on('change', changed)
    if (includeEditors) events.on('presence', presenceChanged)
    changed(project ?? '', revision)
    return () => {
      events.off('change', changed)
      events.off('presence', presenceChanged)
    }
  }, streamExpiry(request, viewer))
}
