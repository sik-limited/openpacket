import { list } from '#lib/server/db.ts'
import { listProjectDeletions } from '#lib/server/project-deletions.ts'
import { pageProfile, allowedProjects, viewerCookie } from '#lib/server/commands/access.ts'
import { currentWorkspace, listWorkspaces, workspaceId } from '#lib/server/workspace.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = ({ cookies }) => {
  const profile = pageProfile(cookies.get(viewerCookie()))
  const projects = allowedProjects(profile)
  return {
    workspace: profile === 'public' ? { id: workspaceId(), name: '' } : currentWorkspace(),
    workspaces: profile === 'management' ? listWorkspaces() : null,
    canManageProjects: profile === 'management',
    deletions: profile === 'management' ? listProjectDeletions() : [],
    items: profile === 'public' ? [] : list().filter((project) => !projects || projects.has(project.id))
  }
}
