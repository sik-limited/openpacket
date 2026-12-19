import { m } from '#lib/paraglide/messages.js'
import type { DatabaseSync } from 'node:sqlite'

// Replay only the compact revision index. Snapshots are immutable, including
// those that are no longer reachable via redo after a new edit.
export function historyTarget(db: DatabaseSync, projectId: string, direction: 'undo' | 'redo') {
  const past: number[] = [],
    future: number[] = []
  const rows = db.prepare('SELECT revision,kind FROM history WHERE project=? ORDER BY revision')
  for (const row of rows.iterate(projectId)) {
    const revision = Number(row.revision)
    if (!past.length) past.push(revision)
    else if (row.kind === 'undo') {
      if (past.length > 1) future.push(past.pop()!)
    } else if (row.kind === 'redo') {
      if (future.length) past.push(future.pop()!)
    } else if (row.kind !== 'save') {
      past.push(revision)
      future.length = 0
    }
  }
  const revision = direction === 'undo' ? past.at(-2) : future.at(-1)
  if (revision === undefined) throw Error(direction === 'undo' ? m.app_undo_empty() : m.app_redo_empty())
  return revision
}
