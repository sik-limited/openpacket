import { memoryChange } from './authoring-memory.ts'
import { z } from 'zod'
import { defineCommand as tool } from './definition.ts'
const id = z.string().min(1).max(100),
  read = { projectId: id },
  snapshot = { ...read, atRevision: z.int().positive().optional() },
  job = z.string().trim().min(1).max(30000)
const scope = z.enum(['public', 'editor']).optional()
export const memoryTools = {
  get_authoring_memory: tool('Inspect project feedback, learning status and inferred editing preferences.', read),
  update_authoring_memory: tool(
    'Editor UI only. Agents cannot change memory. Use get_authoring_memory to inspect preferences.',
    { ...read, expectedRevision: z.int().positive(), expectedMemoryVersion: z.int().nonnegative(), change: memoryChange },
    true
  ),
  search_memory: tool(
    'Search current or historical slides and citations. Set experience=design_and_development for personally performed work with roleEvidence, or any for ordinary search. Public by default.',
    {
      ...snapshot,
      query: job,
      scope,
      pageIds: z.array(id).min(1).max(5000).optional(),
      caseId: z.string().min(1).max(1000).optional(),
      limit: z.int().min(1).max(100).optional(),
      citationLimit: z.int().min(1).max(40).optional(),
      facets: z.array(z.string().trim().min(1).max(500)).min(1).max(12).optional(),
      experience: z.enum(['design_and_development', 'any']).optional(),
      semantic: z.boolean().optional(),
      includeRelated: z.boolean().optional(),
      preferRecent: z.boolean().optional()
    }
  ),
  get_page_context: tool(
    'Read source citations and related pages at the requested revision. Public by default.',
    { ...snapshot, pageId: id, scope }
  ),
  get_wiki_summary: tool('Read a page’s current cited model summary. Public by default.', {
    ...read,
    pageId: id,
    scope
  }),
  generate_wiki_summary: tool(
    'Generate a local cited summary. Public by default. Keeps the current project revision.',
    { ...read, pageId: id, scope },
    true
  ),
  get_public_evidence: tool('Read public evidence at the requested revision, subject to current disclosure.', {
    ...snapshot,
    pageId: id.optional()
  }),
  get_wiki: tool('Read the project skill index and slide links at the requested revision. Public by default.', {
    ...snapshot,
    scope
  }),
  match_job: tool('Propose up to limit public slides (default 12). Inspect assessment for current and proposed coverage, missing or ambiguous conditions and exact quotes. Review before calling set_order.', {
    ...read,
    job,
    limit: z.int().min(1).max(200).optional()
  })
}
export type MemoryCommand = {
  [K in keyof typeof memoryTools]: { name: K; args: z.infer<(typeof memoryTools)[K]['schema']> }
}[keyof typeof memoryTools]
