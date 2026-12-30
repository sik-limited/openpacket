import { changeSummary } from './change-summary'
import { ensureSaved, announceEdit } from './live'
import { transaction } from '../transaction'
import { editorTools } from '../../commands/editor'
import { withReceipt } from './receipts'
import type { EditSource, Project } from '../../types'
import { publicProject } from '../domains/authoring-skills/bindings'
import { OperationError } from './errors'
import { db, readProject } from '../db'
import type { EditorCommand as Command, EditorEdit } from '../../commands/editor'
import { queryEditor } from './editor-queries'
import { applyEdit } from './editor-edits'

function isEdit(cmd: Command): cmd is EditorEdit {
  return editorTools[cmd.name].mutate
}
export function previewEdit(cmd: Command) {
  if (!isEdit(cmd)) throw new OperationError(400, 'Only edits can be previewed')
  return transaction(
    db(),
    () => {
      const before = 'projectId' in cmd.args ? readProject(cmd.args.projectId) : undefined
      const { project } = applyEdit(cmd)
      return { dryRun: true, revision: before?.revision ?? 0, ...changeSummary(before, project) }
    },
    'preview'
  )
}

export type Caller = { source: EditSource }
export function run(
  cmd: Command,
  actor: string,
  requestId?: string,
  caller: Caller = { source: 'api' },
  fields?: string[]
): unknown {
  if (!isEdit(cmd)) return queryEditor(cmd, fields, caller.source !== 'editor')
  const project = 'projectId' in cmd.args ? cmd.args.projectId : ''
  let committed: Project | undefined
  const receipt = withReceipt(db(), { actor, project, requestId, ...cmd }, () => {
    if (project && caller.source !== 'editor') ensureSaved(project)
    const result = applyEdit(cmd, caller.source === 'editor')
    committed = result.project
    // Only record new checkpoints, inside the same transaction as the edit and its receipt.
    if (cmd.name === 'create_project' || committed.revision !== cmd.args.expectedRevision)
      db().prepare('INSERT INTO history_origins(project,revision,source,command) VALUES(?,?,?,?)')
        .run(committed.id, committed.revision, caller.source, cmd.name)
    return { id: result.project.id, revision: result.project.revision, extras: result.extras }
  })
  const state = committed ?? readProject(receipt.id, receipt.revision)
  if (committed && (!('expectedRevision' in cmd.args) || state.revision !== cmd.args.expectedRevision))
    announceEdit(state, cmd.name, caller.source)
  const extras = receipt.extras ?? {}
  return { ...publicProject(state), ...extras }
}
