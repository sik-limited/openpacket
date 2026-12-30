import { recall } from '../domains/memory/recall'
import { workspaceLocal, currentWorkspace } from '../workspace.ts'
import type { z } from 'zod'
import type { Profile } from '../../tools'
import type { Project } from '../../types'
import type { RuntimeCommand, presence, liveEditor } from '../../commands/runtime'
import { db, workspaceEvents, readProject } from '../db'
import { allowedProjects, checkProjects } from './access'
import { changeSummary } from './change-summary'
import { OperationError } from './errors'

type Update = z.infer<typeof presence>
type Editor = z.infer<typeof liveEditor>
type ContextArgs = Extract<RuntimeCommand, { name: 'get_editor_context' }>['args']
const tabs = workspaceLocal(
  () => new Map<string, { editor: Editor | null; sequence: number; timer: NodeJS.Timeout }>()
)
const latest = workspaceLocal(() => new Map<string, { revision: number; command: string; source: string }>())

function notify(projectId: string) {
  workspaceEvents().emit('presence', projectId)
}

export function updatePresence(profile: Profile, input: Update) {
  const { projectId, tabId, sequence, state } = input
  checkProjects(profile, { projectId })
  if (profile === 'public') throw new OperationError(403, 'Editor access required')
  const previous = tabs().get(tabId)
  if (previous && sequence <= previous.sequence) return
  if (!previous && tabs().size >= 256) throw new OperationError(429, 'Too many open editors')
  const editor = state && { projectId, tabId, ...state }
  if (state && !db().prepare('SELECT 1 FROM projects WHERE id=?').get(projectId))
    throw new OperationError(404, 'Unknown project')
  if (previous) clearTimeout(previous.timer)
  const timer = setTimeout(() => {
    tabs().delete(tabId)
    if (editor) notify(projectId)
  }, 45000)
  timer.unref()
  tabs().set(tabId, { editor, sequence, timer })
  if (previous?.editor && previous.editor.projectId !== projectId) notify(previous.editor.projectId)
  if (JSON.stringify(previous?.editor) !== JSON.stringify(editor)) notify(projectId)
}

function openEditors(projectId?: string) {
  return [...tabs().values()].flatMap(({ editor }) =>
    editor && (!projectId || editor.projectId === projectId) ? [editor] : []
  )
}

export function ensureSaved(projectId: string) {
  const pending = openEditors(projectId).filter((editor) => editor.dirtyPageIds.length || editor.saving)
  if (pending.length)
    throw new OperationError(
      409,
      'The user is editing. Wait for the save, then read get_editor_context and the current source before applying changes.',
      {
        reason: 'editor_busy',
        currentRevision: readProject(projectId).revision,
        dirtyPageIds: [...new Set(pending.flatMap((tab) => tab.dirtyPageIds))]
      }
    )
}

export function announceEdit(project: Project, command: string, source: string) {
  const { id, revision } = project
  const change = { revision, command, source }
  if (latest().size >= 500) latest().delete(latest().keys().next().value!)
  latest().set(id, change)
  workspaceEvents().emit('change', id, revision, change)
}

// Search only current project snapshots. A matching history entry or an open
// editor on a different slide must never substitute for an explicit ID.
function projectForPage(pageId: string, permitted?: Set<string>) {
  const matches = db()
    .prepare(
      `SELECT id FROM projects WHERE EXISTS (
      SELECT 1 FROM json_each(projects.data, '$.pages') AS page
      WHERE json_extract(page.value, '$.id') = ?
    )`
    )
    .all(pageId)
    .map((row) => String(row.id))
    .filter((id) => !permitted || permitted.has(id))
  if (matches.length > 1)
    throw new OperationError(409, 'Slide ID matches multiple projects. Specify projectId.', {
      projectIds: matches
    })
  if (!matches.length) throw new OperationError(404, 'Unknown slide ID')
  return matches[0]
}

export function editorContext(profile: Profile, { projectId, pageId, tabId, sinceRevision, brief }: ContextArgs, withMemory = true) {
  const permitted = allowedProjects(profile)
  if (pageId && !projectId) projectId = projectForPage(pageId, permitted)
  const editors = openEditors(projectId).filter(
    (editor) => (!tabId || tabId === editor.tabId) && (!permitted || permitted.has(editor.projectId))
  )
  const target = projectId ?? (editors.length === 1 ? editors[0].projectId : undefined)
  const workspace = currentWorkspace()
  if (!target) return { workspace, editors }
  checkProjects(profile, { projectId: target })
  const project = readProject(target)
  const page = pageId ? project.pages.find((card) => card.id === pageId) : undefined
  if (pageId && !page) throw new OperationError(404, 'Unknown slide ID')
  const last = latest().get(target)
  const changes =
    sinceRevision === undefined ? undefined : changeSummary(readProject(target, sinceRevision), project)
  return {
    workspace,
    editors,
    projectId: target,
    pageId: page?.id,
    pageTitle: page?.title,
    authoringMemory: withMemory
      ? recall(project, pageId ?? (editors.length === 1 && !brief ? editors[0].pageId : undefined), brief)
      : undefined,
    revision: project.revision,
    type: project.type,
    activeGroupId: project.activeGroupId ?? null,
    lastChange:
      last?.revision === project.revision ? { command: last.command, source: last.source } : undefined,
    changes
  }
}
