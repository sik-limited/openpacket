import { z } from 'zod'
import { defineCommand } from './definition.ts'
import { featureTools } from './features.ts'
import { memoryTools } from './memory.ts'
import { id } from './evidence.ts'

const tabId = z.string().uuid()
const pageIds = z.array(id).max(5000)
export const editorState = z.strictObject({
  revision: z.int().positive(),
  pageId: id,
  selectedIds: pageIds,
  dirtyPageIds: pageIds,
  saving: z.boolean()
})
export type EditorState = z.infer<typeof editorState>
const tab = z.strictObject({ projectId: id, tabId })
export const liveEditor = tab.extend(editorState.shape)
export const presence = tab.extend({ sequence: z.int().positive(), state: editorState.nullable() })

const job = { projectId: id, jobId: z.string().uuid() }
export const task = z.discriminatedUnion('name', [
  z.strictObject({ name: z.literal('export_portfolio'), args: featureTools.export_portfolio.schema }),
  z.strictObject({
    name: z.literal('generate_wiki_summary'),
    args: memoryTools.generate_wiki_summary.schema
  }),
  z.strictObject({ name: z.literal('match_job'), args: memoryTools.match_job.schema }),
  z.strictObject({ name: z.literal('search_memory'), args: memoryTools.search_memory.schema })
])
export const runtimeTools = {
  get_editor_context: defineCommand(
    'Read the connected workspace, live editor tabs, current page, selected IDs and unsaved changes. Pass a copied slide ID as pageId alone to resolve its projectId and pageTitle in this workspace, even without an open tab. Pass projectId and sinceRevision to see what changed. Use brief for the intended slide. Apply authoringMemory before creating or editing. Read fresh source before editing. Preserve user changes and never retry a stale patch by only changing the revision.',
    {
      projectId: id.optional(),
      brief: z.string().trim().min(1).max(2000).optional(),
      pageId: id.optional(),
      tabId: tabId.optional(),
      sinceRevision: z.int().positive().optional()
    }
  ),
  start_job: defineCommand(
    'Start an export, summary, search or job match in the background. For exports revision is the requested version, and startedAtRevision is the current version when queued. Poll get_job with the returned projectId and jobId.',
    { task },
    true
  ),
  get_job: defineCommand(
    'Read progress or retrieve a completed result. Results expire after ten minutes.',
    job
  ),
  cancel_job: defineCommand('Cancel a running task and release its renderer or model process.', job, true)
}
export type RuntimeCommand = {
  [K in keyof typeof runtimeTools]: { name: K; args: z.infer<(typeof runtimeTools)[K]['schema']> }
}[keyof typeof runtimeTools]
export type Task = z.infer<typeof task>
