import { progress } from '../operation'
import { m } from '#lib/paraglide/messages.js'
import { readProject } from '../db'
import { output, ExportFailure } from '../render'
import { outputVisibility } from '../domains/delivery/visibility'
import { signExport } from '../domains/history/export-proof'
import { stage } from './files'
import { OperationError } from './errors'
import type { FeatureArgs } from '../../commands/features'
import type { Profile } from '../../tools'
export async function exportPortfolio(args: FeatureArgs<'export_portfolio'>, profile: Profile) {
  const { projectId, revision, format, pageId, sizeLimit, scale } = args
  if (sizeLimit !== undefined && format !== 'pdf') throw Error(m.app_export_limit_pdf_only())
  const project = readProject(projectId, revision),
    ids = pageId ? [pageId] : project.order
  if (project.type === 'resume' && format === 'pdf' && scale !== undefined)
    throw Error(m.app_resume_pdf_scale())
  const byId = new Map(project.pages.map((card) => [card.id, card]))
  const cards = ids.map((id) => {
    const card = byId.get(id)
    if (!card) throw Error(m.app_render_no_slides())
    return card
  })
  const verify = () => {
    const blocked = outputVisibility(project, readProject(projectId), ids)
    if (blocked.length)
      throw new ExportFailure(
        m.app_check_visibility(),
        blocked.map((page) => ({
          pageId: page.id,
          severity: 'error',
          code: page.visibility === 'internal' ? 'private' : 'visibility-review',
          message: page.visibility === 'internal' ? m.app_export_private_content() : m.app_check_visibility()
        }))
      )
  }
  try {
    verify()
    const result = await output(project, cards, format, { sizeLimit, scale })
    verify()
    progress('preparing_file')
    const proof = signExport({
      projectId,
      revision,
      format: result.ext,
      pageIds: ids,
      bytes: result.bytes
    })
    return {
      ...stage(result.bytes, result.mime, profile, 'export', {
        projectId,
        revision,
        pageIds: ids,
        proof,
        format: result.ext
      }),
      actualFormat: result.ext,
      report: result.report
    }
  } catch (e) {
    if (e instanceof ExportFailure) throw new OperationError(422, e.message, e.issues)
    throw e
  }
}
