import type { DatabaseSync } from 'node:sqlite'

// Publish dependent files while the SQLite writer lock is held. Preview runs never publish.
type Publish = () => (() => void) | void
const pending = new WeakMap<DatabaseSync, Publish[]>()
export function beforeCommit(sql: DatabaseSync, publish: Publish) {
  const queue = pending.get(sql)
  if (queue) queue.push(publish)
  else publish()
}

export function transaction<T>(sql: DatabaseSync, apply: () => T, mode: 'commit' | 'preview' = 'commit'): T {
  sql.exec('BEGIN IMMEDIATE')
  const queue: Publish[] = []
  const undo: Array<() => void> = []
  pending.set(sql, queue)
  try {
    const result = apply()
    if (result instanceof Promise)
      throw new TypeError('A SQLite transaction requires a synchronous operation')
    if (mode === 'commit') {
      for (const publish of queue) {
        const cleanup = publish()
        if (cleanup) undo.push(cleanup)
      }
    }
    sql.exec(mode === 'preview' ? 'ROLLBACK' : 'COMMIT')
    return result
  } catch (error) {
    try {
      for (const cleanup of undo.reverse()) cleanup()
    } finally {
      if (sql.isTransaction) sql.exec('ROLLBACK')
    }
    throw error
  } finally {
    pending.delete(sql)
  }
}
