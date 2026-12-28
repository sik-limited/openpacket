import { m } from '#lib/paraglide/messages.js'
import { Conflict } from '../../commands/errors'
import { readProject } from '../../db'

export function readRevision(projectId: string, atRevision?: number, expectedRevision?: number) {
  const current = readProject(projectId)
  if (expectedRevision !== undefined && current.revision !== expectedRevision)
    throw new Conflict(m.app_db_new_changes(), current.revision)
  const project =
    atRevision === undefined || atRevision === current.revision ? current : readProject(projectId, atRevision)
  return {
    current,
    project,
    newerRevision: project.revision !== current.revision ? current.revision : undefined,
    assertCurrent() {
      const latest = readProject(projectId)
      if (latest.revision !== current.revision) throw new Conflict(m.app_db_new_changes(), latest.revision)
    }
  }
}
