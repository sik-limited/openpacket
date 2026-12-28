import type { DatabaseSync } from 'node:sqlite'
import { readSubmission } from './freeze.ts'

/** Returns a detached copy. The caller must validate it and create a new slideGroup transactionally. */
export function submissionGroup(db: DatabaseSync, id: string) {
  const submission = readSubmission(db, id)
  return {
    snapshot: structuredClone(submission.snapshot),
    originalRevision: submission.revision,
    submissionId: submission.id
  }
}
