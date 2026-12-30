import { MAX_TRANSFER_BYTES } from './file-limits.ts'
import { scaleSchema } from './page-size.ts'
import { z } from 'zod'
import { defineCommand as feature } from './definition.ts'
import { id } from './evidence.ts'
import { claimCheckSchema } from './claimCheckSchema.ts'

const revision = z.int().positive(),
  project = { projectId: id },
  at = { ...project, revision }
const page = { ...project, pageId: id },
  fileId = z.string().uuid()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const name = z.string().min(1).max(1000)
const group = z.array(id).min(1).max(5000)
const body = z.string().max(1_000_000)
const skill = { id, body, expectedHash: hash }
const legacySkillProject = { projectId: id.optional(), atRevision: revision.optional() }
const workspaceName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\x00-\x1f\x7f]+$/)
export const featureTools = {
  get_workspace: feature('Identify the active workspace for this connection.', {}),
  list_workspaces: feature('List local workspaces and the current workspace ID.', {}, false, true),
  create_workspace: feature(
    'Create an empty, isolated local workspace. The connection stays in the current workspace.',
    { name: workspaceName },
    true,
    true
  ),
  rename_workspace: feature(
    'Rename this workspace without changing its ID or moving its projects.',
    { name: workspaceName },
    true,
    true
  ),
  begin_file_upload: feature(
    'Start a bounded chunked upload. Supply the complete file SHA-256.',
    { size: z.int().positive().max(MAX_TRANSFER_BYTES), sha256: hash },
    true
  ),
  get_file_upload: feature('Inspect upload progress and resume at the returned offset.', { fileId }),
  append_file_chunk: feature(
    'Append a base64 chunk at its byte offset; retrying identical bytes is safe.',
    { fileId, offset: z.int().nonnegative(), base64: z.string().min(4).max(349528) },
    true
  ),
  finish_file_upload: feature(
    'Verify the size and SHA-256 and make the upload available to commands.',
    { fileId },
    true
  ),
  release_file: feature('Release a temporary file or cancel an incomplete upload.', { fileId }, true),
  read_file_chunk: feature('Read a bounded base64 chunk and its hashes from a prepared download.', {
    fileId,
    offset: z.int().nonnegative(),
    length: z.int().min(1).max(262144).optional()
  }),
  plan_board_layout: feature(
    'Calculate board positions for move_pages. Omit pageIds for the whole board. A selection must have identical slide group memberships or the result contains no moves.',
    {
      ...at,
      pageIds: z.array(id).min(1).max(5000).optional(),
      action: z.enum(['auto', 'left', 'right', 'top', 'bottom', 'horizontal', 'vertical']),
      mode: z.enum(['right', 'down', 'free']).optional(),
      gap: z.number().min(8).max(10000).optional(),
      wrapEvery: z.int().min(0).max(5000).optional()
    }
  ),
  preview_copy_pages: feature('Check source and destination, return the token required by copy_pages.', {
    sourceProjectId: id,
    sourceRevision: revision,
    targetProjectId: id,
    targetRevision: revision,
    pageIds: group
  }),
  list_assets: feature('List assets in the project.', project),
  upload_asset: feature(
    'Store a project image or font (8 MB) or video (32 MB). Use asset://<hash> in HTML src, poster or CSS url(), including @font-face.',
    { ...project, name, fileId },
    true
  ),
  get_asset: feature('Prepare a local download of a project asset.', { ...project, hash }),
  get_thumbnail: feature(
    'Render the source thumbnail at a revision. Include pageId for the resolved presentation.',
    {
      ...at,
      pageId: id.optional(),
      version: revision
    }
  ),
  get_presentation_page: feature(
    'Read resolved presentation text with asset:// references. Use get_asset for file bytes.',
    {
      ...at,
      pageId: id,
      sequenceId: id.nullable().optional()
    }
  ),
  compare_presentations: feature('Get resolved slide orders and text for comparison.', {
    ...project,
    revision: revision.optional()
  }),
  check_claims: feature('Compare supplied metric claims for inconsistencies.', claimCheckSchema.shape),
  check_project_claims: feature(
    'Check performance citations. revision guards the current project; atRevision selects a snapshot.',
    {
      ...project,
      revision: revision.optional(),
      atRevision: revision.optional()
    }
  ),
  preview_source_change: feature('Inspect the impact of changing one source element.', {
    ...at,
    pageId: id,
    elementId: name,
    text: z.string().max(100000)
  }),
  preview_common_change: feature('Inspect the impact of changing a shared value.', {
    ...at,
    key: name,
    value: z.string().max(100000)
  }),
  preview_change_proposal: feature(
    'Inspect the effect of a saved change proposal on each presentation before approval.',
    {
      ...project,
      atRevision: revision.optional(),
      proposalId: id,
      changeIds: z.array(id).min(1).max(100).optional()
    }
  ),
  get_page_evidence: feature(
    'Read evidence at a project revision, including stale IDs.',
    {
      ...page,
      atRevision: revision.optional()
    },
    false,
    true
  ),
  get_requirement_links: feature('Read explicit links for a job hash at the requested revision.', {
    ...project,
    jobHash: hash,
    atRevision: revision.optional()
  }),
  export_portfolio: feature(
    'Export at a pixel scale (default 1.5) with a temporary fileId valid for ten minutes. Internal slides are blocked, including when the current version is internal. Pass pageIds to export those slides in the given order, pageId for one slide, or neither for the whole composition (compositionId, else the active group). With compositionId, selected slides must belong to that composition and use its text and numbering. Set vector for a PDF with selectable text and vector shapes (no scale). Resume PDFs are always vector. imageQuality picks web or print. For image output: 1.5× at JPEG 85, or 300 dpi on a full A4 page at JPEG 96; an explicit scale overrides its scale. For vector PDFs it fits embedded images to 150 or 300 ppi as shown and stores opaque ones as JPEG; omit it to keep the original images. Paper dimensions stay fixed. sizeLimit adjusts image PDFs automatically. For vector PDFs it reports overage so you can retry with web images.',
    {
      ...at,
      format: z.enum(['pdf', 'png', 'jpg']),
      pageId: id.optional(),
      pageIds: z.array(id).min(1).max(5000).optional(),
      compositionId: id.optional(),
      scale: scaleSchema.optional(),
      vector: z.boolean().optional(),
      imageQuality: z.enum(['web', 'print']).optional(),
      sizeLimit: z.int().positive().max(1_000_000_000).optional()
    },
    true
  ),
  save_submission: feature(
    'Archive an exact verified export by fileId.',
    {
      ...project,
      fileId,
      company: z.string().max(1000),
      role: z.string().max(1000),
      posting: z.string().max(100000)
    },
    true,
    true
  ),
  list_submissions: feature('List archived submissions for this project.', project, false, true),
  get_submission: feature(
    'Read metadata or prepare a historical submission download.',
    { id, download: z.boolean().optional() },
    false,
    true
  ),
  create_backup: feature('Prepare a private project backup for download.', project, false, true),
  restore_backup: feature('Restore an uploaded backup into a new project.', { fileId }, true, true),
  duplicate_project: feature('Copy a project, with its history and assets, into a new project.', project, true, true),
  list_authoring_skills: feature(
    'Find writing skills to use in the current workspace. Supply projectId only to inspect archived assignments.',
    { ...legacySkillProject, query: z.string().max(500).optional() }
  ),
  get_authoring_skill: feature(
    'Read the current workspace skill by skillId before writing. Supply projectId only to read a legacy assignment or snapshot.',
    { ...legacySkillProject, skillId: id.optional(), pageId: id.optional() }
  ),
  list_skill_files: feature('List local writing skill files.', {}, false, true),
  get_skill_file: feature('Read a local writing skill.', { id }, false, true),
  create_skill_file: feature(
    'Create or clone a writing skill.',
    { id: id.optional(), body, cloneFrom: id.optional(), sourceHash: hash.optional() },
    true,
    true
  ),
  update_skill_file: feature('Save a writing skill if its content hash still matches.', skill, true, true),
  set_skill_scope: feature(
    'Share a saved skill within the active workspace or make it personal. Supply its current hash when sharing.',
    { id, scope: z.enum(['personal', 'shared']), expectedHash: hash.optional() },
    true,
    true
  )
}
export type FeatureCommand = {
  [K in keyof typeof featureTools]: { name: K; args: z.infer<(typeof featureTools)[K]['schema']> }
}[keyof typeof featureTools]

export type FeatureArgs<N extends FeatureCommand['name']> = Extract<FeatureCommand, { name: N }>['args']
