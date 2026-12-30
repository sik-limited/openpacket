import { m } from '#lib/paraglide/messages.js'
import { readProject } from '../db'
import type { Project } from '../../types'
import { OperationError } from './errors'

// Check the requested revision AND the latest classification. Existing frozen
// submissions remain immutable, but a temporary download is still revocable.
export function checkExportAccess(projectId: string, ids: string[], snapshot?: Project) {
  const current = readProject(projectId)
  const restricted = new Set<string>()
  for (const page of current.pages) if (page.visibility === 'internal') restricted.add(page.id)
  for (const page of snapshot?.pages ?? []) if (page.visibility === 'internal') restricted.add(page.id)
  const issues = ids
    .filter((id) => restricted.has(id))
    .map((pageId) => ({
      pageId,
      code: 'internal',
      severity: 'error',
      message: m.export_internal()
    }))
  if (issues.length) throw new OperationError(422, m.export_internal(), issues)
}
