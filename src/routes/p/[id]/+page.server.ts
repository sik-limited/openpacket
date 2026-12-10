import { pageProfile, checkProjects, viewerCookie } from '#lib/server/commands/access.ts'
import { m } from '#lib/paraglide/messages.js'
import { editorProject } from '#lib/server/editor-previews.ts'
import { readProject, source } from '#lib/server/db.ts'
import { publicProject } from '#lib/server/domains/authoring-skills/bindings.ts'
import { error } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'
export const load: PageServerLoad = ({ params, cookies }) => {
  const profile = pageProfile(cookies.get(viewerCookie()))
  if (profile === 'public') error(403, m.app_local_only())
  try {
    checkProjects(profile, {projectId: params.id})
    const project = readProject(params.id),
      c = project.pages.find((c) => c.id === project.order[0])!
    return { project: editorProject(publicProject(project)), slide: { ...c, ...source(c.version) } }
  } catch {
    error(404, m.app_route_project_not_found())
  }
}
