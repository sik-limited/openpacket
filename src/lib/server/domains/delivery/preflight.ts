import { m } from '#lib/paraglide/messages.js'
export type ExportIssue = { pageId: string; severity: 'error' | 'warning'; code: string; message: string }
export type PreflightPage = {
  id: string
  visibility?: 'public' | 'private' | 'review'
  emptyFields?: string[]
  missingImages?: string[]
  missingVideos?: string[]
  missingFonts?: string[]
  renderError?: string
  timedOut?: boolean
  bodyClipped?: boolean
  decorationClipped?: boolean
}

/** Resource and layout observations are collected by the renderer, not inferred from source HTML. */
export function preflight(pages: PreflightPage[]): { issues: ExportIssue[]; blocked: boolean } {
  const issues: ExportIssue[] = []
  for (const p of pages) {
    const add = (severity: ExportIssue['severity'], code: string, message: string) =>
      issues.push({ pageId: p.id, severity, code, message })
    if (p.visibility === 'private') add('error', 'private', m.app_export_private_content())
    if (p.visibility === 'review') add('error', 'visibility-review', m.app_check_visibility())
    if (p.timedOut) add('error', 'timeout', m.app_export_page_timeout())
    if (p.renderError) add('error', 'render', p.renderError)
    for (const field of p.emptyFields ?? []) add('warning', 'empty', m.app_export_empty_value({ field }))
    for (const image of p.missingImages ?? []) add('warning', 'image', m.app_export_image_load({ image }))
    for (const _video of p.missingVideos ?? []) add('warning', 'media', m.app_render_media_failed())
    for (const font of p.missingFonts ?? []) add('warning', 'font', m.app_export_font_load({ font }))
    if (p.bodyClipped) add('warning', 'body-clipped', m.app_export_body_clipped())
    if (p.decorationClipped) add('warning', 'decoration-clipped', m.app_export_decoration_clipped())
  }
  return { issues, blocked: issues.some((issue) => issue.severity === 'error') }
}
