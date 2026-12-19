import { m } from '#lib/paraglide/messages.js'
import { thumbnail } from '#lib/server/render.ts'
import { readProject } from '#lib/server/db.ts'
import type { RequestHandler } from '@sveltejs/kit'
export const GET: RequestHandler = async ({ params, url }) => {
  try {
    const version = Number(params.version)
    if (!Number.isSafeInteger(version) || version <= 0) throw Error(m.app_thumbnail_version_invalid())
    const projectId = url.searchParams.get('projectId'),
      revision = url.searchParams.get('revision'),
      pageId = url.searchParams.get('pageId')
    const rev = Number(revision)
    if (!projectId || !revision || !Number.isSafeInteger(rev) || rev <= 0)
      throw Error(m.app_thumbnail_group_scope_invalid())
    const project = readProject(projectId, rev)
    const bytes = await thumbnail(project, version, pageId)
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-cache' }
    })
  } catch {
    return new Response(null, { status: 400 })
  }
}
