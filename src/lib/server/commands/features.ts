import { currentWorkspace, listWorkspaces, saveWorkspace, workspaceId } from '../workspace.ts'
import { OperationError } from './errors'
import { m } from '#lib/paraglide/messages.js'
import type { FeatureCommand } from '../../commands/features'
import type { Profile } from '../../tools'
import { readRevision } from '../domains/knowledge/revision-read'
import { publicEvidenceBoundary } from '../domains/knowledge/evidence-source'
import { checkClaims } from '../domains/review/claim-check'
import { copyPreview } from '../domains/library/feature-copy'
import {
  projectClaims,
  sourceImpact,
  commonImpact,
  previewProposalImpact
} from '../domains/review/feature-inspection'
import { presentationPage, comparePresentations } from '../domains/sequences/feature-presentation'
import { pageEvidence } from '../domains/knowledge/feature-evidence'
import { listProjectAssets, downloadAsset, downloadThumbnail, uploadAsset } from './feature-assets'
import { exportPortfolio } from './feature-export'
import { saveSubmission, projectSubmissions, getSubmission } from './feature-submissions'
import { backupProject, restoreProject, duplicateProject } from './feature-backup'
import {
  skillFiles, skillFile, createSkillFile, updateSkillFile,
  listAuthoringSkills, getAuthoringSkill, setSkillScope
} from './feature-skills'

import {
  beginUpload,
  uploadStatus,
  discardFile,
  appendChunk,
  finishUpload,
  readChunk,
  CHUNK_SIZE
} from './files'
import { planBoardLayout } from './feature-layout'

export async function executeFeature(cmd: FeatureCommand, profile: Profile, requestId?: string) {
  switch (cmd.name) {
    case 'get_workspace':
      return currentWorkspace()
    case 'list_workspaces':
      return { currentId: workspaceId(), workspaces: listWorkspaces() }
    case 'create_workspace':
    case 'rename_workspace': {
      const result = saveWorkspace(cmd.args.name, cmd.name === 'create_workspace')
      if (!result) throw new OperationError(409, m.workspace_name_taken())
      return result
    }
    case 'begin_file_upload':
      return beginUpload(cmd.args.size, cmd.args.sha256, profile)
    case 'get_file_upload':
      return uploadStatus(cmd.args.fileId, profile)
    case 'append_file_chunk':
      return appendChunk(cmd.args.fileId, cmd.args.offset, cmd.args.base64, profile)
    case 'finish_file_upload':
      return finishUpload(cmd.args.fileId, profile)
    case 'release_file':
      return discardFile(cmd.args.fileId, profile)
    case 'read_file_chunk':
      return readChunk(cmd.args.fileId, cmd.args.offset, cmd.args.length ?? CHUNK_SIZE, profile)
    case 'plan_board_layout':
      return planBoardLayout(cmd.args)

    case 'preview_copy_pages':
      return copyPreview(cmd.args)
    case 'list_assets':
      return listProjectAssets(cmd.args)
    case 'get_asset':
      return downloadAsset(cmd.args, profile)
    case 'get_thumbnail':
      return downloadThumbnail(cmd.args, profile)
    case 'upload_asset':
      return uploadAsset(cmd.args, profile)
    case 'get_presentation_page':
      return presentationPage(cmd.args)
    case 'compare_presentations':
      return comparePresentations(cmd.args)
    case 'check_claims':
      return checkClaims(cmd.args)
    case 'check_project_claims':
      return projectClaims(cmd.args, profile)
    case 'preview_source_change':
      return sourceImpact(cmd.args, profile)
    case 'preview_common_change':
      return commonImpact(cmd.args, profile)
    case 'preview_change_proposal':
      return previewProposalImpact(cmd.args, profile)
    case 'get_page_evidence':
      return pageEvidence(cmd.args)
    case 'get_requirement_links': {
      const snapshot = readRevision(cmd.args.projectId, cmd.args.atRevision)
      let links = snapshot.project.requirementEvidence?.[cmd.args.jobHash] ?? []
      if (snapshot.project !== snapshot.current && profile !== 'management') {
        const boundary = publicEvidenceBoundary(snapshot.project, snapshot.current)
        const allowed = new Set(snapshot.project.evidence?.filter(boundary.allows).map(({ id }) => id))
        links = links.filter(({ evidenceId }) => allowed.has(evidenceId))
      }
      snapshot.assertCurrent()
      return { revision: snapshot.project.revision, currentRevision: snapshot.newerRevision, links }
    }
    case 'export_portfolio':
      return exportPortfolio(cmd.args, profile)
    case 'save_submission':
      return saveSubmission(cmd.args, profile, requestId)
    case 'list_submissions':
      return projectSubmissions(cmd.args)
    case 'get_submission':
      return getSubmission(cmd.args, profile)
    case 'create_backup':
      return backupProject(cmd.args, profile)
    case 'restore_backup':
      return restoreProject(cmd.args, profile)
    case 'duplicate_project':
      return duplicateProject(cmd.args)
    case 'list_authoring_skills':
      return listAuthoringSkills(cmd.args, profile)
    case 'get_authoring_skill':
      return getAuthoringSkill(cmd.args, profile)
    case 'list_skill_files':
      return skillFiles()
    case 'get_skill_file':
      return skillFile(cmd.args)
    case 'create_skill_file':
      return createSkillFile(cmd.args)
    case 'update_skill_file':
      return updateSkillFile(cmd.args)
    case 'set_skill_scope':
      return setSkillScope(cmd.args)
  }
}
