import { m } from '#lib/paraglide/messages.js'
import { db, readProject, source } from '../../db'
import { previewCopy, signCopyPreview } from './copy-preview'
import { OperationError } from '../../commands/errors'

export function copyPreview(input: {
  sourceProjectId: string
  sourceRevision: number
  targetProjectId: string
  targetRevision: number
  pageIds: string[]
}) {
  const from = readProject(input.sourceProjectId, input.sourceRevision),
    current = readProject(input.sourceProjectId),
    to = readProject(input.targetProjectId)
  if (to.revision !== input.targetRevision) throw new OperationError(409, m.app_evidence_project_changed())
  const plan = previewCopy(db(), from, to, input.pageIds, source, current)
  return {
    ...plan,
    token: plan.valid ? signCopyPreview({ ...input, sourceCurrentRevision: current.revision }) : null
  }
}
