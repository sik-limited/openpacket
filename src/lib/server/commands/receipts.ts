import { transaction } from '../transaction'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { m } from '#lib/paraglide/messages.js'
import { Conflict } from './errors'

export function initializeReceipts(sql: DatabaseSync) {
  sql.exec(`CREATE TABLE IF NOT EXISTS command_receipts(
    actor TEXT NOT NULL, project TEXT NOT NULL, request TEXT NOT NULL,
    signature TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(actor, project, request)
  ) WITHOUT ROWID`)
}

type Request = { actor: string; project: string; requestId?: string; name: string; args: unknown }

function signature({ name, args }: Request) {
  const body = JSON.stringify([name, args], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]])
        )
      : value
  )
  return createHash('sha256').update(body).digest('hex')
}

// The lookup and the write share the SQLite writer lock. Only synchronous domain mutations belong here.
export function withReceipt<T>(sql: DatabaseSync, request: Request, apply: () => T): T {
  const { actor, project, requestId } = request
  if (!requestId) return transaction(sql, apply)
  const digest = signature(request)
  return transaction(sql, () => {
    const previous = sql
      .prepare('SELECT signature,result FROM command_receipts WHERE actor=? AND project=? AND request=?')
      .get(actor, project, requestId)
    if (previous) {
      if (previous.signature !== digest) throw new Conflict(m.app_db_request_reused())
      return JSON.parse(String(previous.result)) as T
    }
    const result = apply()
    sql
      .prepare('INSERT INTO command_receipts VALUES(?,?,?,?,?)')
      .run(actor, project, requestId, digest, JSON.stringify(result))
    return result
  })
}
