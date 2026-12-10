import { m } from '#lib/paraglide/messages.js'
import { fileEvidenceAvailable } from './evidence-index.ts'
import { readRevision } from './revision-read'

export function pageEvidence(input: { projectId: string; pageId: string; atRevision?: number }) {
  const snapshot = readRevision(input.projectId, input.atRevision)
  const project = snapshot.project,
    page = project.pages.find((p) => p.id === input.pageId)
  if (!page) throw Error(m.app_source_slide_missing())
  const result = {
    revision: project.revision,
    currentRevision: snapshot.newerRevision,
    pageVersion: String(page.version),
    evidence: (project.evidence ?? [])
      .filter((item) => item.source.pageId === input.pageId)
      .map((item) =>
        item.source.kind === 'file'
          ? { ...item, source: { ...item.source, available: fileEvidenceAvailable(item.source.path) } }
          : item
      ),
    staleIds: (project.evidence ?? [])
      .filter((item) => item.source.pageId === input.pageId && item.source.version !== String(page.version))
      .map((item) => item.id)
  }
  snapshot.assertCurrent()
  return result
}
