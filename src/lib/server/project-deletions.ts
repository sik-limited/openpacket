import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { m } from '#lib/paraglide/messages.js'
import type { Project, ScheduledProject } from '../types'
import { checkpoint, cleanProjectAssets, db, projectSummary, purgeProject, workspaceEvents } from './db'
import { Conflict, OperationError } from './commands/errors'
import { transaction } from './transaction'
import { listWorkspaces, withWorkspace, workspaceDirectory, workspaceLocal } from './workspace'

const retention = 24 * 60 * 60 * 1000
const retry = 60 * 1000
const cleanup = workspaceLocal(() => ({ timer: undefined as ReturnType<typeof setTimeout> | undefined }))

function summary(project: Project, deleteAt: number): ScheduledProject {
  const { id, title, type, revision } = project
  return { id, title, type, revision, deleteAt }
}

export function listProjectDeletions(): ScheduledProject[] {
  return db().prepare('SELECT data,delete_at FROM project_deletions WHERE delete_at>? ORDER BY delete_at, id')
    .all(Date.now())
    .map((row) => summary(JSON.parse(String(row.data)) as Project, Number(row.delete_at)))
}

export function scheduleProjectDeletion(id: string, expectedRevision: number) {
  const sql = db()
  const scheduled = transaction(sql, () => {
    const active = sql.prepare('SELECT data FROM projects WHERE id=?').get(id)
    const pending = active ? undefined :
      sql.prepare('SELECT data,delete_at FROM project_deletions WHERE id=? AND delete_at>?').get(id, Date.now())
    const row = active ?? pending
    if (!row) throw new OperationError(404, m.app_route_project_not_found())
    const project = JSON.parse(String(row.data)) as Project
    if (project.sample) throw new OperationError(404, m.app_route_project_not_found())
    if (project.revision !== expectedRevision) throw new Conflict(m.app_db_new_changes(), project.revision)
    if (pending) return summary(project, Number(pending.delete_at))
    const deleteAt = Date.now() + retention
    sql.prepare('INSERT INTO project_deletions(id,delete_at,data) VALUES(?,?,?)')
      .run(id, deleteAt, JSON.stringify(project))
    sql.prepare('DELETE FROM projects WHERE id=?').run(id)
    return summary(project, deleteAt)
  })
  armCleanup()
  workspaceEvents().emit('change', id, scheduled.revision + 1)
  return scheduled
}

export function restoreProjectDeletion(id: string, expectedRevision: number) {
  const sql = db()
  const project = transaction(sql, () => {
    const row = sql.prepare('SELECT data FROM project_deletions WHERE id=? AND delete_at>?').get(id, Date.now())
    if (!row) throw new OperationError(404, m.app_project_deletion_unavailable())
    const project = JSON.parse(String(row.data)) as Project
    if (project.revision !== expectedRevision) throw new Conflict(m.app_db_new_changes(), project.revision)
    sql.prepare('DELETE FROM project_deletions WHERE id=?').run(id)
    project.updated = Date.now()
    return checkpoint(project, m.app_history_project_restored(), 'save')
  })
  armCleanup()
  workspaceEvents().emit('change', id, project.revision)
  return projectSummary(project)
}

function expireDeletions() {
  const sql = db()
  const expired = transaction(sql, () => {
    const removed: { project: Project; hashes: string[] }[] = []
    for (const row of sql.prepare('SELECT data FROM project_deletions WHERE delete_at<=?').all(Date.now())) {
      const project = JSON.parse(String(row.data)) as Project
      removed.push({ project, hashes: purgeProject(sql, project) })
    }
    return removed
  })
  for (const { project, hashes } of expired) {
    cleanProjectAssets(sql, hashes)
    workspaceEvents().emit('change', project.id, project.revision + 1)
  }
}

function runCleanup() {
  try {
    expireDeletions()
    armCleanup()
  } catch (error) {
    console.error('Could not clean up expired projects', error)
    cleanup().timer = setTimeout(runCleanup, retry).unref()
  }
}

function armCleanup() {
  const state = cleanup()
  clearTimeout(state.timer)
  const next = db().prepare('SELECT min(delete_at) AS deadline FROM project_deletions').get()!.deadline
  state.timer = typeof next === 'number' ? setTimeout(runCleanup, Math.max(0, next - Date.now())).unref() : undefined
}

export function startProjectDeletionCleanup() {
  for (const workspace of listWorkspaces()) {
    withWorkspace(workspace, () => {
      if (existsSync(join(workspaceDirectory(), 'portfolio.sqlite'))) armCleanup()
    })
  }
}
