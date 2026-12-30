import { sizeInput } from './page-size.ts'
import { pageOperations } from './page-operations.ts'
import { z } from 'zod'
import { id, evidenceSchema } from './evidence.ts'
import { defineCommand as tool } from './definition.ts'
import { authoredRequirements } from './recommendation.ts'
const title = z.string().trim().min(1).max(140)
const read = { projectId: id },
  write = { ...read, expectedRevision: z.int().positive() }
const fields = { title: title.optional(), notes: z.string().max(16000).optional() }
const pagePatch = {
  ...fields,
  operations: pageOperations.optional()
}
const importBatch = {
  root: z.string().min(1).max(4096),
  files: z
    .array(z.strictObject({ path: z.string().min(1).max(4096), selector: z.string().max(4096).optional() }))
    .min(1)
    .max(500)
}
const order = z.array(id).min(1).max(5000)
const rules = z.strictObject({
  required: z.array(id).max(5000),
  excluded: z.array(id).max(5000),
  fixed: z.array(z.strictObject({ pageId: id, position: z.int().nonnegative().max(4999) })).max(5000)
})
export const editorTools = {
  list_projects: tool('List portfolios and resumes with their current revisions.', {}),
  create_project: tool(
    'Create a portfolio (HD by default) or a resume (US Letter by default) with a preset or custom page size.',
    { title, type: z.enum(['portfolio', 'resume']).default('portfolio'), pageSize: sizeInput.optional() },
    true
  ),
  set_page_size: tool(
    'Resize every page and reset overrides, or provide pageIds to resize only those pages. With pageIds, null restores inheritance. Keeps HTML, CSS and JS intact.',
    { ...write, pageSize: sizeInput.nullable(), pageIds: order.optional() },
    true
  ),
  get_project: tool(
    'Read the current project or an earlier snapshot, including page IDs, layout, order and groups. For a slide index use _options.fields ["revision","pages.id","pages.title","pages.version"].',
    { ...read, atRevision: z.int().positive().optional() }
  ),
  review_recommendation: tool(
    'Compare assessment (public passages and explicit evidence) and requirements (explicit links only) in the current and proposed order. revision guards the current project; atRevision selects the snapshot.',
    {
      ...read,
      revision: z.int().positive().optional(),
      atRevision: z.int().positive().optional(),
      job: z.string().max(100000).default(''),
      limit: z.int().min(1).max(5000),
      target: id.optional(),
      sequenceId: id.nullable().optional(),
      requirements: authoredRequirements.optional()
    }
  ),
  save_page_evidence: tool(
    'Replace the evidence of one slide, preserving exact source versions.',
    evidenceSchema.shape,
    true,
    true
  ),
  save_requirement_links: tool(
    'Link requirements to evidence for a job.',
    {
      ...write,
      job: z.string().max(100000).default(''),
      requirements: authoredRequirements.optional(),
      links: z.array(z.strictObject({ requirementId: id, evidenceId: id })).max(5000)
    },
    true
  ),
  rename_project: tool('Rename the project.', { ...write, title }, true),
  get_page: tool('Read a slide source and current authoringMemory. Follow the user first, then relevant feedback and inferred patterns. Verify claims in examples. Historical reads return the source without current memory. Set outline for a paged outline or use _options.fields to request only needed fields.', {
    ...read,
    pageId: id,
    atRevision: z.int().positive().optional(),
    outline: z.boolean().optional(),
    offset: z.int().nonnegative().optional()
  }),
  add_page: tool(
    'First read get_editor_context with brief and apply authoringMemory. Add a page in the project format to the active group at a zero-based index (default: end of the active branch) with optional HTML, CSS, JS and wiki notes.',
    {
      ...write,
      ...fields,
      index: z.int().nonnegative().max(4999).optional(),
      pageSize: sizeInput.optional(),
      html: z.string().optional(),
      css: z.string().optional(),
      js: z.string().optional()
    },
    true
  ),
  copy_pages: tool(
    'Copy selected pages from a confirmed project revision into the library without changing order.',
    {
      ...write,
      sourceProjectId: id,
      sourceRevision: z.int().positive(),
      pageIds: z.array(id).min(1).max(5000),
      token: z.string().length(64)
    },
    true
  ),
  preview_import_pages: tool(
    'Inspect HTML files and relative assets within an explicitly chosen local folder without writing.',
    { ...read, ...importBatch },
    false,
    true
  ),
  import_pages: tool(
    'Register an inspected HTML batch without changing presentation order. Supply a request ID for retries.',
    { ...write, ...importBatch },
    true,
    true
  ),
  delete_page: tool(
    'Delete one slide (pageId) or several slides (pageIds) from the project and all groups in a single edit. Give exactly one of them. A saved group left with no slides is deleted too. The edit is reversible through project history.',
    { ...write, pageId: id.optional(), pageIds: z.array(id).min(1).max(5000).optional() },
    true
  ),
  set_page_archived: tool(
    'Archive or restore a slide without changing its presentation references.',
    { ...write, pageId: id, archived: z.boolean() },
    true
  ),
  patch_page: tool(
    'Apply authoringMemory from get_page before drafting. Patch page metadata or content atomically. Read get_page first. Use unique selectors and preserve unrelated edits.',
    {
      ...write,
      pageId: id,
      expectedVersion: z.int().positive().optional(),
      ...pagePatch
    },
    true
  ),
  inspect_presentation_page: tool(
    'Inspect the source targets, template slots and text override conflicts for a presentation page.',
    { ...read, atRevision: z.int().positive().optional(), sequenceId: id.nullable(), pageId: id }
  ),
  set_sequence_text: tool(
    'Set presentation-specific text for an existing data-element-id and exact source version.',
    {
      ...write,
      sequenceId: id.nullable(),
      pageId: id,
      elementId: id,
      sourceVersion: z.int().positive(),
      text: z.string().max(16000)
    },
    true
  ),
  clear_sequence_text: tool(
    'Remove one presentation-specific text override and restore its source text.',
    { ...write, sequenceId: id.nullable(), pageId: id, elementId: id },
    true
  ),
  set_common_value: tool(
    'Set or remove a versioned project common value; metrics require caseId and period.',
    {
      ...write,
      key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/),
      value: z.string().max(16000).nullable(),
      kind: z.enum(['contact', 'link', 'name', 'metric']).optional(),
      caseId: id.optional(),
      period: z.string().trim().min(1).max(140).optional()
    },
    true
  ),
  set_presentation_numbering: tool(
    'Set cover page and whether this presentation numbers the cover; fills only designated template slots.',
    {
      ...write,
      sequenceId: id.nullable(),
      coverPageId: id.nullable().optional(),
      numberCover: z.boolean().optional()
    },
    true
  ),
  set_order: tool(
    'Set the active slide group from ordered page IDs. Omitted pages stay in the library.',
    { ...write, order, followOrder: z.boolean().optional() },
    true
  ),
  transfer_group_page: tool(
    'Move an ungrouped or exclusively owned slide into a saved group at a zero-based index. Activates the destination and updates both orders and board positions atomically.',
    { ...write, pageId: id, targetGroupId: id, index: z.int().nonnegative().max(4999) },
    true
  ),
  detach_page: tool(
    'Remove a slide from its artboard stack or a slide group (default: active), retaining the source slide.',
    {
      ...write,
      pageId: id,
      stackId: id.optional(),
      groupId: id.optional(),
      position: z
        .strictObject({ x: z.number().min(-1e6).max(1e6), y: z.number().min(-1e6).max(1e6) })
        .optional()
    },
    true
  ),
  create_change_proposal: tool(
    'Save a reviewable multi-page change proposal without modifying slides.',
    {
      ...write,
      changes: z
        .array(
          z.strictObject({
            id,
            pageId: id,
            expectedVersion: z.int().positive(),
            dependsOn: z.array(id).max(100),
            ...pagePatch
          })
        )
        .min(1)
        .max(100)
    },
    true
  ),
  apply_change_proposal: tool(
    'Approve selected proposal items atomically after revision, version and dependency validation.',
    { ...write, proposalId: id, changeIds: z.array(id).min(1).max(100) },
    true
  ),
  set_page_visibility: tool(
    'Classify a slide as public, internal or awaiting review.',
    { ...write, pageId: id, visibility: z.enum(['public', 'internal', 'review']) },
    true
  ),
  set_page_dependencies: tool(
    'Set required predecessor and recommended companion slides. Does not modify presentation order.',
    { ...write, pageId: id, requires: z.array(id).max(5000), companions: z.array(id).max(5000) },
    true
  ),
  inspect_sequence: tool(
    'Inspect a candidate presentation for missing, misordered or excluded prerequisites and missing companions, without changing it.',
    { ...read, sequenceId: id.nullable().optional(), order: order.optional() }
  ),
  arrange_pages: tool(
    'Arrange all artboards in presentation order followed by excluded slides.',
    write,
    true
  ),
  move_page: tool(
    'Position an artboard without changing the slide order.',
    { ...write, pageId: id, x: z.number().min(-1e6).max(1e6), y: z.number().min(-1e6).max(1e6) },
    true
  ),
  move_pages: tool(
    'Atomically position multiple artboards without changing the slide order.',
    {
      ...write,
      positions: z
        .array(
          z.strictObject({ pageId: id, x: z.number().min(-1e6).max(1e6), y: z.number().min(-1e6).max(1e6) })
        )
        .min(1)
        .max(5000)
    },
    true
  ),
  set_pages_locked: tool(
    'Lock or unlock artboard positions independently of manual placement.',
    { ...write, pageIds: z.array(id).min(1).max(5000), locked: z.boolean() },
    true
  ),
  create_board_group: tool(
    'Create a collapsible artboard stack without changing slide groups.',
    { ...write, name: title, pageIds: z.array(id).min(2).max(5000) },
    true
  ),
  set_board_group_collapsed: tool(
    'Collapse or expand an artboard stack.',
    { ...write, groupId: id, collapsed: z.boolean() },
    true
  ),
  remove_board_group: tool(
    'Dissolve an artboard stack without deleting slides.',
    { ...write, groupId: id },
    true
  ),
  insert_pages_into_sequence: tool(
    'Insert ordered pages into a named or default slide group, skipping pages already present.',
    {
      ...write,
      sequenceId: id.nullable(),
      pageIds: z.array(id).min(1).max(5000),
      index: z.int().nonnegative().max(5000)
    },
    true
  ),
  set_sequence_rules: tool(
    'Set required, excluded and fixed-position rules for one slide group.',
    {
      ...write,
      sequenceId: id.nullable(),
      rules,
      order: order.optional()
    },
    true
  ),
  set_compositions: tool(
    'Set the saved submission compositions in order. Use groupIds for dynamic groups or supply pageIds for an exact ordered selection. Omit id for new entries.',
    {
      ...write,
      compositions: z.array(z.strictObject({
        id: id.optional(),
        name: title,
        job: z.string().max(30000).optional(),
        groupIds: z.array(id).max(5000),
        pageIds: order.optional()
      })).max(500)
    },
    true
  ),
  save_sequence: tool(
    'Save a named slide group with its order and the related job description for reuse.',
    {
      ...write,
      name: title,
      job: z.string().max(30000).optional(),
      rules: rules.optional(),
      order: order.optional(),
      nextGroupIds: z
        .array(id)
        .max(5000)
        .optional()
        .describe('Board branches only. Does not append slides to the presentation.'),
      apply: z.boolean().optional()
    },
    true
  ),
  load_sequence: tool(
    'Switch to a saved slide group. Use null for the default group.',
    { ...write, sequenceId: id.nullable() },
    true
  ),
  set_sequence_links: tool(
    'Replace the ordered board-only links from one group without changing its slides or export order.',
    { ...write, sequenceId: id, nextGroupIds: z.array(id).max(5000) },
    true
  ),
  rename_sequence: tool('Rename a slide group.', { ...write, sequenceId: id, name: title }, true),
  remove_sequence: tool(
    'Remove a slide group, retaining its pages and project history.',
    { ...write, sequenceId: id },
    true
  ),
  create_sequence_from_submission: tool(
    'Create an independent editable slide group from an immutable submitted snapshot without changing the submission.',
    { ...write, submissionId: id, name: title },
    true,
    true
  ),
  undo: tool('Undo the latest project edit without discarding history.', write, true),
  redo: tool('Redo the most recently undone project edit.', write, true),
  save_project: tool('Create an explicit saved checkpoint across all slides.', write, true),
  history: tool('List draft and manual checkpoints for a project or one page.', {
    ...read,
    pageId: id.optional(),
    before: z.int().positive().optional()
  }),
  restore: tool(
    'Restore a project revision, or only one slide from it. Creates a new draft.',
    { ...write, revision: z.int().positive(), pageId: id.optional() },
    true
  )
}
export type EditorName = keyof typeof editorTools
export type EditorCommand = {
  [K in EditorName]: { name: K; args: z.infer<(typeof editorTools)[K]['schema']> }
}[EditorName]

export type EditorEdit = Extract<
  EditorCommand,
  { name: 'create_project' } | { args: { expectedRevision: number } }
>
export type EditorQuery = Exclude<EditorCommand, EditorEdit>
