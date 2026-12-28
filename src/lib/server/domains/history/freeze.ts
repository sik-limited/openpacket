import { m } from '#lib/paraglide/messages.js'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export type SubmissionInput = {
  projectId: string
  revision: number
  format: 'pdf' | 'png' | 'jpg' | 'zip'
  company: string
  role: string
  posting: string
  /** Resolved, self-contained presentation and asset references at export time. */
  snapshot: unknown
  bytes: Uint8Array
}
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export function initializeSubmissions(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, revision INTEGER NOT NULL,
    created INTEGER NOT NULL, format TEXT NOT NULL, company TEXT NOT NULL,
    role TEXT NOT NULL, posting TEXT NOT NULL, snapshot TEXT NOT NULL,
    bytes BLOB NOT NULL, sha256 TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS submissions_project ON submissions(project_id, created);
  CREATE TRIGGER IF NOT EXISTS submissions_no_update BEFORE UPDATE ON submissions
  BEGIN SELECT RAISE(ABORT, 'submission is immutable'); END;`)
}

export function freezeSubmission(db: DatabaseSync, input: SubmissionInput) {
  if (
    !input.projectId ||
    !Number.isSafeInteger(input.revision) ||
    input.revision <= 0 ||
    !input.bytes.byteLength
  )
    throw Error(m.app_submission_invalid())
  if (!['pdf', 'png', 'jpg', 'zip'].includes(input.format)) throw Error(m.app_submission_unsupported())
  const snapshot = JSON.stringify(input.snapshot)
  if (snapshot === undefined) throw Error(m.app_submission_group_missing())
  const id = randomUUID(),
    created = Date.now(),
    bytes = Buffer.from(input.bytes),
    sha256 = digest(bytes)
  db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
    id,
    input.projectId,
    input.revision,
    created,
    input.format,
    input.company,
    input.role,
    input.posting,
    snapshot,
    bytes,
    sha256
  )
  return { id, created, sha256, size: bytes.byteLength }
}

export function readSubmission(db: DatabaseSync, id: string) {
  const row = db.prepare('SELECT * FROM submissions WHERE id=?').get(id)
  if (!row) throw Error(m.app_submission_missing())
  const bytes = Buffer.from(row.bytes as Uint8Array)
  if (digest(bytes) !== row.sha256) throw Error(m.app_submission_integrity())
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    revision: Number(row.revision),
    created: Number(row.created),
    format: String(row.format),
    company: String(row.company),
    role: String(row.role),
    posting: String(row.posting),
    snapshot: JSON.parse(String(row.snapshot)) as unknown,
    bytes,
    sha256: String(row.sha256)
  }
}
export function listSubmissions(db: DatabaseSync, projectId: string) {
  return db
    .prepare(
      'SELECT id, revision, created, format, company, role, posting, sha256, length(bytes) AS size FROM submissions WHERE project_id=? ORDER BY created DESC, id'
    )
    .all(projectId)
}
