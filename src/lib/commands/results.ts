import { pageSizeSchema } from './page-size.ts'
import { z } from 'zod'
import { editorTools, type EditorEdit } from './editor.ts'
import type { Name } from '../tools.ts'
import { liveEditor } from './runtime.ts'

const id = z.string()
const text = z.string()
const ids = z.array(id)
const count = z.int().nonnegative()
const documentType = z.enum(['portfolio', 'resume'])
const revision = z.int().positive()
const record = z.looseObject({})
const records = z.array(record)
const page = z.looseObject({ id, version: revision, pageSize: pageSizeSchema.optional() })
const memoryView = z.object({
  version: count, enabled: z.boolean(), observedPages: count, feedback: records, learned: records
})
const authoringMemory = memoryView.extend({ relatedSlides: records }).optional()
const resolvedPage = page.extend({ pageSize: pageSizeSchema })
const project = z.looseObject({
  id,
  type: documentType,
  pageSize: pageSizeSchema,
  revision,
  title: z.string(),
  order: z.array(id),
  pages: z.array(page),
  slideGroups: records
})
const file = z.looseObject({
  fileId: z.string().uuid(),
  mime: z.string(),
  size: z.int().positive(),
  expires: z.int(),
  sha256: z.string(),
  download: z.string()
})
const summary = z.union([
  z.looseObject({
    status: z.literal('ready'),
    projectId: id,
    pageId: id,
    version: revision,
    sentences: z.array(
      z.object({
        text,
        sources: z.array(
          z.looseObject({
            pageId: id,
            version: revision,
            field: z.enum(['body', 'notes']),
            start: count,
            end: count,
            quote: text
          })
        )
      })
    )
  }),
  z.looseObject({ status: z.enum(['missing', 'unavailable', 'stale']), message: text })
])
const skill = z.looseObject({
  id,
  name: text,
  description: text,
  body: text,
  hash: text,
  scope: z.enum(['personal', 'shared']).optional(),
  readOnly: z.literal(true).optional()
})
const savedSkill = z.looseObject({ skill, reused: z.boolean() })
const sourceRange = z.object({ start: count, end: count })
const requirementStatus = z.enum(['included', 'elsewhere', 'insufficient'])
const citation = z.object({
  id,
  kind: text,
  claim: text,
  sourceKind: z.enum(['page', 'file', 'url']),
  location: sourceRange.optional(),
  quote: text.optional(),
  caseId: id.optional()
})
const comparisons = z.array(z.object({ leftId: id, rightId: id, reason: text }))
const claims = z.looseObject({ conflicts: comparisons, reviews: comparisons, claimCount: count })
const impact = z.looseObject({ revision, results: records, unchangedSubmissions: ids })
const upload = z.looseObject({ fileId: id, offset: count, size: count, expires: count, sha256: text })
const job = z.looseObject({
  jobId: id,
  projectId: id,
  startedAtRevision: revision,
  revision,
  name: text,
  status: z.enum(['queued', 'running', 'completed', 'cancelled', 'failed']),
  progress: z.object({ stage: text, completed: count, total: count }),
  expires: count.optional(),
  result: record.optional(),
  error: z.looseObject({ message: text }).optional(),
  stale: z.boolean().optional()
})
const workspace = z.strictObject({ id, name: text })
const specific = {
  get_workspace: workspace,
  create_workspace: workspace,
  rename_workspace: workspace,
  list_workspaces: z.strictObject({ currentId: id, workspaces: z.array(workspace) }),
  get_authoring_memory: memoryView,
  update_authoring_memory: memoryView,
  get_editor_context: z.looseObject({
    authoringMemory,
    workspace,
    projectId: id.optional(),
    pageId: id.optional(),
    pageTitle: text.optional(),
    revision: revision.optional(),
    type: documentType.optional(),
    editors: z.array(liveEditor),
    activeGroupId: id.nullable().optional(),
    lastChange: z.object({ command: text, source: text }).optional(),
    changes: z.object({ changedFields: ids, changedPageIds: ids, removedPageIds: ids }).optional()
  }),
  start_job: job,
  get_job: job,
  cancel_job: job,
  get_wiki_summary: summary,
  generate_wiki_summary: summary,
  get_wiki: z.looseObject({
    revision,
    scope: z.enum(['public', 'editor']),
    topics: z.record(text, ids),
    pages: z.array(z.object({ id, title: text }))
  }),
  match_job: z.looseObject({
    revision,
    order: ids,
    engine: text,
    gaps: ids,
    assessment: records,
    conflict: text.optional(),
    evidence: z.array(z.object({ id, reason: text }))
  }),
  get_authoring_skill: z.looseObject({
    skill: skill.nullable(),
    mode: text.optional(),
    diskStatus: text.optional()
  }),
  get_skill_file: skill,
  create_skill_file: savedSkill,
  update_skill_file: savedSkill,
  set_skill_scope: skill,
  review_recommendation: z.looseObject({
    revision,
    assessment: records,
    requirements: z.array(
      z.object({
        requirement: z.looseObject({ id, text, kind: text }),
        status: requirementStatus,
        proposedStatus: requirementStatus.optional(),
        evidenceIds: ids
      })
    ),
    currentOrder: ids,
    evidence: z.record(
      id,
      z.object({ pageId: id, version: text, location: sourceRange, quote: text, kind: text.optional() })
    ),
    plan: record,
    titles: z.record(text, text),
    alternatives: record.optional()
  }),
  preview_import_pages: z.looseObject({
    valid: z.boolean(),
    expectedCount: count,
    pages: records,
    assets: records,
    failures: records
  }),
  preview_copy_pages: z.looseObject({
    sourceProjectId: id,
    sourceRevision: revision,
    targetProjectId: id,
    targetRevision: revision,
    pages: records,
    missing: records,
    valid: z.boolean(),
    token: text.nullable()
  }),
  inspect_presentation_page: z.looseObject({
    revision,
    pageId: id,
    sourceVersion: revision,
    targets: records,
    slots: records,
    overrides: records,
    conflicts: records,
    resolvedHtml: text.optional(),
    error: text.optional()
  }),
  inspect_sequence: z.looseObject({
    revision,
    order: ids,
    issues: records,
    missingRequired: ids,
    missingCompanions: ids,
    additionalRequiredCount: count
  }),
  get_presentation_page: resolvedPage.extend({
    presentationRevision: revision,
    html: text,
    css: text,
    js: text
  }),
  check_claims: claims,
  check_project_claims: claims.extend({ revision, claims: z.record(id, record), unverified: records }),
  preview_source_change: impact.extend({ pageId: id, version: revision, elementId: id }),
  preview_change_proposal: z.looseObject({
    revision,
    currentRevision: revision.optional(),
    proposalId: id,
    presentations: records,
    unusedPageIds: ids,
    unchangedSubmissions: ids
  }),
  preview_common_change: impact.extend({ key: text }),
  get_page_evidence: z.looseObject({ revision, pageVersion: text, evidence: records, staleIds: ids }),
  get_submission: z.union([
    file,
    z.looseObject({
      id,
      projectId: id,
      revision,
      created: count,
      format: text,
      company: text,
      role: text,
      posting: text,
      snapshot: record,
      sha256: text
    })
  ]),
  upload_asset: z.looseObject({ hash: text, mime: text, name: text, size: count }),
  begin_file_upload: upload,
  get_file_upload: upload.extend({ complete: z.boolean() }),
  append_file_chunk: z.object({ offset: count }),
  finish_file_upload: file.omit({ download: true }),
  release_file: z.object({ released: z.literal(true) }),
  read_file_chunk: z.object({
    nextOffset: count,
    size: count,
    mime: text,
    sha256: text,
    chunkSha256: text,
    base64: text,
    eof: z.boolean()
  }),
  plan_board_layout: z.looseObject({
    revision,
    positions: z.array(z.object({ pageId: id, x: z.number(), y: z.number() }))
  }),
  get_project: project,
  get_page: resolvedPage.extend({ authoringMemory }),
  list_projects: z.array(z.looseObject({ id, type: documentType, title: z.string(), revision })),
  list_authoring_skills: records,
  history: records,
  list_submissions: records,
  compare_presentations: records,
  get_thumbnail: file,
  export_portfolio: file,
  create_backup: file,
  get_asset: file,
  restore_backup: z.looseObject({ projectId: id }),
  duplicate_project: z.looseObject({ projectId: id }),
  save_submission: z.looseObject({ id, sha256: z.string(), size: z.int() }),
  get_requirement_links: z.looseObject({ revision, links: records }),
  get_public_evidence: z.looseObject({ revision, evidence: records }),
  get_page_context: z.looseObject({
    revision,
    pageId: id,
    version: revision,
    citations: z.array(citation),
    related: records
  }),
  search_memory: z.looseObject({
    revision,
    hits: z.array(
      z.looseObject({ id, version: revision, excerpt: text.optional(), citations: z.array(citation), roleEvidence: records.optional() })
    ),
    coverage: z.array(z.object({ query: z.string(), citationIds: z.array(id) })),
    assessment: z.object({
      status: z.enum(['grounded_matches', 'insufficient_evidence', 'needs_clarification']),
      issues: records
    })
  }),
  list_assets: z.looseObject({ assets: records }),
  list_skill_files: z.looseObject({ skills: records })
} satisfies Record<Exclude<Name, EditorEdit['name']>, z.ZodType>

export function resultSchema(name: Name): z.ZodType {
  if (Object.hasOwn(editorTools, name) && editorTools[name as keyof typeof editorTools].mutate) return project
  return specific[name as keyof typeof specific]
}
