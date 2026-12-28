import { compositionProject } from '../../domains/sequences/submission-routes'
import { progress } from '../operation'
import { m } from '#lib/paraglide/messages.js'
import { readProject } from '../db'
import { output, ExportFailure } from '../render'
import { jpegQuality, qualityScale } from '../../page-format'
import { vectorImageOptions } from '../domains/delivery/optimize-images'
import { signExport } from '../domains/history/export-proof'
import { stage } from './files'
import { OperationError } from './errors'
import type { FeatureArgs } from '../../commands/features'
import type { Profile } from '../../tools'
export async function exportPortfolio(args: FeatureArgs<'export_portfolio'>, profile: Profile) {
  const { projectId, revision, format, pageId, sizeLimit, imageQuality } = args
  if (args.vector && format !== 'pdf') throw Error(m.app_export_vector_pdf_only())
  if (sizeLimit !== undefined && format !== 'pdf') throw Error(m.app_export_limit_pdf_only())
  if (pageId && args.pageIds) throw Error(m.app_export_pages_conflict())
  // Chosen slides export in the order given; otherwise the whole composition in its order.
  const chosen = args.pageIds ?? (pageId ? [pageId] : undefined)
  if (chosen && new Set(chosen).size !== chosen.length) throw Error(m.app_export_pages_duplicate())
  const { compositionId } = args
  const project = compositionProject(readProject(projectId, revision), compositionId),
    ids = chosen ?? project.order
  if (chosen && compositionId) {
    const members = new Set(project.order)
    if (chosen.some((id) => !members.has(id))) throw Error(m.app_slide_not_in_group())
  }
  const vector = format === 'pdf' && (project.type === 'resume' || !!args.vector)
  if (vector && args.scale !== undefined)
    throw Error(project.type === 'resume' ? m.app_resume_pdf_scale() : m.app_export_vector_scale())
  const byId = new Map(project.pages.map((card) => [card.id, card]))
  const cards = ids.map((id) => {
    const card = byId.get(id)
    if (!card) throw Error(m.app_render_no_slides())
    return card
  })
  // Raster output takes its pixel scale and JPEG quality from the image quality; vector output
  // keeps text and shapes as they are and fits only its images to the matching resolution.
  const scale =
    args.scale ?? (imageQuality && !vector ? qualityScale(project, cards, imageQuality) : undefined)
  const quality = imageQuality && !vector ? jpegQuality[imageQuality] : undefined
  const images = imageQuality && vector ? vectorImageOptions[imageQuality] : undefined
  try {
    const result = await output(project, cards, format, { sizeLimit, scale, vector, quality, images })
    progress('preparing_file')
    const proof = signExport({
      projectId,
      revision,
      format: result.ext,
      pageIds: ids,
      compositionId,
      bytes: result.bytes
    })
    return {
      ...stage(result.bytes, result.mime, profile, 'export', {
        projectId,
        revision,
        pageIds: ids,
        compositionId,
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
